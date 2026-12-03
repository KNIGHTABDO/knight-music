import CryptoKit
import Foundation

/// Everything Orfeo keeps on the device that can't be re-synced from the library:
/// preferences, looks, EQ, AI / Discord credentials, Knight chats, extra server addresses, and which songs
/// each device had downloaded. Stored on the Navidrome account itself (see `AccountBackupService`).
struct BackupContent: Codable, Equatable, Sendable {
    var defaults: [String: DefaultsValue] = [:]
    /// Keychain account → secret.
    var secrets: [String: String] = [:]
    var serverAddresses: [String] = []
    /// Knight chat files by file name.
    var conversations: [String: Data] = [:]
    /// Device kind ("phone" / "pad") → downloaded song ids.
    var downloads: [String: [String]] = [:]
    /// Keychain account → `enc1:` ciphertext from the server copy that this device could not open (sealed under a
    /// different password). Never coded on its own: `BackupCodec.encode` folds it back into `secrets` so it survives.
    var undecryptedSecrets: [String: String] = [:]

    private enum CodingKeys: String, CodingKey {
        case defaults, secrets, serverAddresses, conversations, downloads
    }

    /// Stable fingerprint, used to tell whether anything changed since the last sync.
    var fingerprint: String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(self) else { return UUID().uuidString }
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

struct BackupEnvelope: Codable, Sendable {
    static let currentFormat = 1

    var format: Int = Self.currentFormat
    var updatedAt: Date
    var deviceId: String
    var deviceName: String
    var appVersion: String
    var content: BackupContent
}

/// The backup travels in the comment of a private, empty playlist owned by the user.
enum BackupCodec {
    static let playlistName = "Orfeo Backup"
    /// The name backups had before the Orfeo rename; still recognized so old backups restore.
    static let legacyPlaylistName = "Knight Music Backup"
    static let commentPrefix = "KMBACKUP1:"

    static func isBackup(_ playlist: Playlist) -> Bool {
        playlist.comment?.hasPrefix(commentPrefix) == true
            || playlist.name == playlistName || playlist.name == legacyPlaylistName
    }

    // MARK: Secret protection

    /// Secrets are AES-GCM sealed with a key from the account password + username, so a restore on another
    /// device signed into the same server can open them, while the server (and anyone reading the playlist) cannot.
    private static let secretPrefix = "enc1:"
    // Old app name on purpose: changing the salt would make every existing backup unreadable.
    private static let hkdfSalt = Data("KnightMusic.backup.secrets.v1".utf8)

    static func secretKey(password: String, username: String) -> SymmetricKey? {
        guard !password.isEmpty else { return nil }
        let ikm = SymmetricKey(data: Data((username + "\u{0}" + password).utf8))
        return HKDF<SHA256>.deriveKey(inputKeyMaterial: ikm, salt: hkdfSalt, info: Data("secrets".utf8), outputByteCount: 32)
    }

    private static func sealSecrets(_ secrets: [String: String], key: SymmetricKey?) -> [String: String] {
        // No password to derive a key from: upload no new secrets rather than clear text.
        guard let key else { return [:] }
        var out: [String: String] = [:]
        for (name, value) in secrets {
            do {
                let box = try AES.GCM.seal(Data(value.utf8), using: key)
                if let combined = box.combined { out[name] = secretPrefix + combined.base64EncodedString() }
            } catch {
                Log.app.error("Backup: sealing \(name) failed: \(error)")
            }
        }
        return out
    }

    private static func openSecrets(_ secrets: [String: String], key: SymmetricKey?) -> (opened: [String: String], undecrypted: [String: String]) {
        var out: [String: String] = [:]
        var undecrypted: [String: String] = [:]
        for (name, value) in secrets {
            guard value.hasPrefix(secretPrefix) else { out[name] = value; continue } // older clear-text backup
            guard let key,
                  let data = Data(base64Encoded: String(value.dropFirst(secretPrefix.count))),
                  let box = try? AES.GCM.SealedBox(combined: data),
                  let plain = try? AES.GCM.open(box, using: key),
                  let text = String(data: plain, encoding: .utf8) else {
                Log.app.error("Backup: could not decrypt \(name) (different password?); keeping it sealed")
                undecrypted[name] = value
                continue
            }
            out[name] = text
        }
        return (out, undecrypted)
    }

    static func encode(_ envelope: BackupEnvelope, key: SymmetricKey?) throws -> String {
        var envelope = envelope
        var sealed = sealSecrets(envelope.content.secrets, key: key)
        // A local plaintext replaces it; otherwise keep the sealed copy so a device that can open it still can.
        for (name, ciphertext) in envelope.content.undecryptedSecrets where sealed[name] == nil {
            sealed[name] = ciphertext
        }
        envelope.content.secrets = sealed
        envelope.content.undecryptedSecrets = [:]
        let json = try JSONEncoder().encode(envelope)
        let compressed = try (json as NSData).compressed(using: .zlib) as Data
        return commentPrefix + compressed.base64EncodedString()
    }

    static func decode(_ comment: String?, key: SymmetricKey?) -> BackupEnvelope? {
        guard let comment, comment.hasPrefix(commentPrefix),
              let compressed = Data(base64Encoded: String(comment.dropFirst(commentPrefix.count))) else { return nil }
        do {
            let json = try (compressed as NSData).decompressed(using: .zlib) as Data
            var envelope = try JSONDecoder().decode(BackupEnvelope.self, from: json)
            (envelope.content.secrets, envelope.content.undecryptedSecrets) = openSecrets(envelope.content.secrets, key: key)
            guard envelope.format <= BackupEnvelope.currentFormat else {
                Log.app.error("Backup was written by a newer Orfeo (format \(envelope.format)); update the app to use it")
                return nil
            }
            return envelope
        } catch {
            Log.app.error("Backup on server is unreadable: \(error)")
            return nil
        }
    }
}

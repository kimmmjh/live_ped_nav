import ExpoModulesCore
import NMSSH

internal final class BoardSshException: GenericException<String> {
  override var reason: String {
    param
  }
}

// Minimal SSH client used to install the field-capture service on a new RUBIK Pi from the phone:
// password login, running a command and collecting its output, and SFTP uploads.
public final class BoardSshModule: Module {
  private var sessions: [String: NMSSHSession] = [:]
  private let lock = NSLock()

  private func session(_ id: String) throws -> NMSSHSession {
    lock.lock()
    defer { lock.unlock() }
    guard let session = sessions[id], session.isConnected else {
      throw BoardSshException("SSH 연결이 닫혔습니다.")
    }
    return session
  }

  private func openSftp(_ id: String) throws -> NMSFTP {
    let current = try session(id)
    let sftp = NMSFTP(session: current)
    guard sftp.connect() else {
      throw BoardSshException("SFTP를 열 수 없습니다.")
    }
    return sftp
  }

  public func definition() -> ModuleDefinition {
    Name("BoardSsh")
    Events("onUploadProgress")

    AsyncFunction("connect") { (host: String, port: Int, username: String, password: String) -> [String: String] in
      // NMSSH headers carry no nullability; binding through an Optional works for either import.
      let created: NMSSHSession? = NMSSHSession(host: host, port: port, andUsername: username)
      guard let session = created else {
        throw BoardSshException("SSH 세션을 만들 수 없습니다.")
      }
      session.timeout = NSNumber(value: 15)
      guard session.connect() else {
        throw BoardSshException("보드에 SSH로 접속할 수 없습니다.")
      }
      // Password authentication only (Ubuntu's default); keyboard-interactive is handled on Android.
      guard session.authenticate(byPassword: password), session.isAuthorized else {
        session.disconnect()
        throw BoardSshException("Auth fail: 계정 또는 비밀번호를 확인해 주세요.")
      }
      let id = UUID().uuidString
      self.lock.lock()
      self.sessions[id] = session
      self.lock.unlock()
      return ["id": id, "fingerprint": session.fingerprint(.MD5) ?? ""]
    }

    // Runs a command and returns its output. NMSSH does not expose the exit status, so the JavaScript
    // side appends an exit marker to every command and reads it from the output.
    AsyncFunction("exec") { (id: String, command: String, timeoutSeconds: Int) -> [String: Any] in
      let channel = try self.session(id).channel
      channel.requestPty = false
      var error: NSError?
      // execute(_:error:timeout:) returns nil on failure (nullable in NMSSHChannel.h).
      let output = channel.execute(command, error: &error, timeout: NSNumber(value: timeoutSeconds)) ?? ""
      if let error = error, output.isEmpty {
        throw BoardSshException(error.localizedDescription)
      }
      return ["code": -1, "output": output]
    }

    AsyncFunction("upload") { (id: String, localUri: String, remotePath: String) in
      let path = localUri.hasPrefix("file:") ? (URL(string: localUri)?.path ?? localUri) : localUri
      let total = (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? NSNumber)?.doubleValue ?? 0
      let sftp = try self.openSftp(id)
      defer { sftp.disconnect() }
      var reported: UInt = 0
      let written = sftp.writeFile(atPath: path, toFileAtPath: remotePath) { sent in
        if sent - reported >= 256 * 1024 || Double(sent) >= total {
          reported = sent
          self.sendEvent("onUploadProgress", ["id": id, "sent": Double(sent), "total": total])
        }
        return true
      }
      if !written {
        throw BoardSshException("보드로 파일을 보내지 못했습니다.")
      }
    }

    // Writes a small private file without putting its contents on a command line.
    AsyncFunction("writePrivateFile") { (id: String, remotePath: String, text: String) in
      let sftp = try self.openSftp(id)
      defer { sftp.disconnect() }
      guard sftp.writeContents(Data(text.utf8), toFileAtPath: remotePath) else {
        throw BoardSshException("보드에 파일을 쓰지 못했습니다.")
      }
      var error: NSError?
      _ = try self.session(id).channel.execute("chmod 600 '\(remotePath)'", error: &error, timeout: NSNumber(value: 15))
    }

    Function("disconnect") { (id: String) in
      self.lock.lock()
      let session = self.sessions.removeValue(forKey: id)
      self.lock.unlock()
      session?.disconnect()
    }

    OnDestroy {
      self.lock.lock()
      let all = Array(self.sessions.values)
      self.sessions.removeAll()
      self.lock.unlock()
      all.forEach { $0.disconnect() }
    }
  }
}

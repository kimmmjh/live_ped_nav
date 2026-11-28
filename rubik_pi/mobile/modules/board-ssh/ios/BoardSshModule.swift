import Boardssh
import ExpoModulesCore
import Foundation

internal final class BoardSshException: GenericException<String> {
  override var reason: String { param }
}

private final class UploadProgress: NSObject, BoardsshProgressProtocol {
  private let onUpdate: (Int64, Int64) -> Void

  init(onUpdate: @escaping (Int64, Int64) -> Void) {
    self.onUpdate = onUpdate
  }

  func update(_ sent: Int64, total: Int64) {
    onUpdate(sent, total)
  }
}

public final class BoardSshModule: Module {
  private var sessions: [String: BoardsshClient] = [:]
  private let lock = NSLock()

  private func session(_ id: String) throws -> BoardsshClient {
    lock.lock()
    defer { lock.unlock() }
    guard let session = sessions[id] else {
      throw BoardSshException("SSH 연결이 닫혔습니다.")
    }
    return session
  }

  public func definition() -> ModuleDefinition {
    Name("BoardSsh")
    Events("onUploadProgress")

    AsyncFunction("connect") { (host: String, port: Int, username: String, password: String) -> [String: String] in
      var error: NSError?
      guard let client = BoardsshConnect(host, port, username, password, &error) else {
        if let error { throw error }
        throw BoardSshException("SSH 세션을 만들 수 없습니다.")
      }
      let id = UUID().uuidString
      self.lock.lock()
      self.sessions[id] = client
      self.lock.unlock()
      return ["id": id, "fingerprint": client.fingerprint()]
    }

    AsyncFunction("exec") { (id: String, command: String, timeoutSeconds: Int) -> [String: Any] in
      let result: BoardsshCommandResult? = try self.session(id).exec(command, timeoutSeconds: timeoutSeconds)
      guard let result else {
        throw BoardSshException("보드의 명령 실행 결과를 읽지 못했습니다.")
      }
      return ["code": result.code, "output": result.output]
    }

    AsyncFunction("upload") { (id: String, localUri: String, remotePath: String) in
      let path = localUri.hasPrefix("file:") ? (URL(string: localUri)?.path ?? localUri) : localUri
      let progress = UploadProgress { sent, total in
        self.sendEvent("onUploadProgress", ["id": id, "sent": Double(sent), "total": Double(total)])
      }
      try self.session(id).upload(path, remotePath: remotePath, progress: progress)
    }

    AsyncFunction("writePrivateFile") { (id: String, remotePath: String, text: String) in
      try self.session(id).writePrivateFile(remotePath, text: text)
    }

    Function("disconnect") { (id: String) in
      self.lock.lock()
      let session = self.sessions.removeValue(forKey: id)
      self.lock.unlock()
      session?.disconnect()
    }

    OnDestroy {
      self.lock.lock()
      let sessions = self.sessions
      self.sessions.removeAll()
      self.lock.unlock()
      sessions.values.forEach { $0.disconnect() }
    }
  }
}

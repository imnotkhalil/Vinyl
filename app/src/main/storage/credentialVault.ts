import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { safeStorage } from 'electron'
import type { AuthUserProfile, OnlineSource } from '../../shared/types'

export interface StoredCredential {
  source: OnlineSource
  cookie: string
  token?: string
  profile?: AuthUserProfile
  loginMethod: 'qr' | 'web-fallback'
  updatedAt: number
}

interface VaultFile {
  encrypted: boolean
  payload: string
}

export class CredentialVault {
  private readonly filePath: string
  private entries: Partial<Record<OnlineSource, StoredCredential>> = {}

  constructor(filePath: string) {
    this.filePath = filePath
    this.load()
  }

  private load(): void {
    if (!existsSync(this.filePath)) return
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8')) as VaultFile
      let jsonStr: string
      if (raw.encrypted && safeStorage.isEncryptionAvailable()) {
        jsonStr = safeStorage.decryptString(Buffer.from(raw.payload, 'base64'))
      } else {
        jsonStr = Buffer.from(raw.payload, 'base64').toString('utf-8')
      }
      this.entries = JSON.parse(jsonStr)
    } catch {
      this.entries = {}
    }
  }

  private persist(): void {
    // A locked or unavailable macOS Keychain must never downgrade cookies to Base64.
    const encrypted = safeStorage.isEncryptionAvailable()
    if (process.platform === 'darwin' && !encrypted) return
    mkdirSync(dirname(this.filePath), { recursive: true })
    const jsonStr = JSON.stringify(this.entries)
    let file: VaultFile
    if (encrypted) {
      file = {
        encrypted: true,
        payload: safeStorage.encryptString(jsonStr).toString('base64')
      }
    } else {
      file = {
        encrypted: false,
        payload: Buffer.from(jsonStr, 'utf-8').toString('base64')
      }
    }
    writeFileSync(this.filePath, JSON.stringify(file, null, 2), 'utf-8')
  }

  get(source: OnlineSource): StoredCredential | undefined {
    return this.entries[source]
  }

  set(cred: StoredCredential): void {
    this.entries[cred.source] = cred
    this.persist()
  }

  delete(source: OnlineSource): void {
    delete this.entries[source]
    this.persist()
  }
}

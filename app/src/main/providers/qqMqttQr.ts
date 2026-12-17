import crypto from 'crypto'
import https from 'https'
import type { Duplex } from 'stream'

const QQ_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

export interface QQMqttQrState {
  status: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error'
  message: string
  cookies?: Record<string, string>
  rawPayload?: string
}

function encMqttStr(s: string): Buffer {
  const b = Buffer.from(s, 'utf8')
  return Buffer.concat([Buffer.from([(b.length >> 8) & 0xff, b.length & 0xff]), b])
}

function encUserProp(key: string, value: string): Buffer {
  return Buffer.concat([Buffer.from([0x26]), encMqttStr(key), encMqttStr(value)])
}

function encVarInt(n: number): Buffer {
  const out: number[] = []
  let v = n
  do {
    let b = v % 128
    v = Math.floor(v / 128)
    if (v > 0) b |= 0x80
    out.push(b)
  } while (v > 0)
  return Buffer.from(out)
}

function readVarInt(buf: Buffer, offset: number): { value: number; next: number } | null {
  let mult = 1
  let value = 0
  let pos = offset
  for (let i = 0; i < 4; i++) {
    if (pos >= buf.length) return null
    const byte = buf[pos++]
    value += (byte & 0x7f) * mult
    if ((byte & 0x80) === 0) return { value, next: pos }
    mult *= 128
  }
  return null
}

function makeWsFrame(opcode: number, payload: Buffer): Buffer {
  const mask = crypto.randomBytes(4)
  const masked = Buffer.alloc(payload.length)
  for (let i = 0; i < payload.length; i++) {
    masked[i] = payload[i] ^ mask[i & 3]
  }
  let hdr: Buffer
  if (payload.length < 126) {
    hdr = Buffer.from([0x80 | opcode, 0x80 | payload.length])
  } else if (payload.length < 65536) {
    hdr = Buffer.from([
      0x80 | opcode,
      0x80 | 126,
      (payload.length >> 8) & 0xff,
      payload.length & 0xff
    ])
  } else {
    hdr = Buffer.alloc(10)
    hdr[0] = 0x80 | opcode
    hdr[1] = 0x80 | 127
    hdr.writeBigUInt64BE(BigInt(payload.length), 2)
  }
  return Buffer.concat([hdr, mask, masked])
}

function parseConnackServerRef(pkt: Buffer): string {
  const rem = readVarInt(pkt, 1)
  if (!rem) return ''
  // Fixed header + variable header (2 bytes: ack flags + reason code) + props length
  const propLen = readVarInt(pkt, rem.next + 2)
  if (!propLen) return ''
  let i = propLen.next
  const end = Math.min(pkt.length, propLen.next + propLen.value)
  while (i < end) {
    const id = pkt[i++]
    if (id === 0x1c) {
      if (i + 2 > end) break
      const len = (pkt[i] << 8) | pkt[i + 1]
      return pkt.subarray(i + 2, i + 2 + len).toString('utf8')
    } else if (id === 0x26) {
      if (i + 2 > end) break
      const kl = (pkt[i] << 8) | pkt[i + 1]
      i += 2 + kl
      if (i + 2 > end) break
      const vl = (pkt[i] << 8) | pkt[i + 1]
      i += 2 + vl
    } else if (id === 0x12 || id === 0x15 || id === 0x16 || id === 0x1a || id === 0x1f) {
      if (i + 2 > end) break
      const l = (pkt[i] << 8) | pkt[i + 1]
      i += 2 + l
    } else if (id === 0x13 || id === 0x21 || id === 0x22) {
      i += 2
    } else if (id === 0x11 || id === 0x27) {
      i += 4
    } else {
      i += 1
    }
  }
  return ''
}

function parsePublishPacket(pkt: Buffer): {
  topic: string
  userProps: Record<string, string>
  payloadText: string
} | null {
  const flags = pkt[0] & 0x0f
  const qos = (flags >> 1) & 0x03
  const rem = readVarInt(pkt, 1)
  if (!rem) return null
  let pos = rem.next
  const pktEnd = Math.min(pkt.length, rem.next + rem.value)
  if (pos + 2 > pktEnd) return null
  const topicLen = (pkt[pos] << 8) | pkt[pos + 1]
  pos += 2
  const topic = pkt.subarray(pos, pos + topicLen).toString('utf8')
  pos += topicLen
  if (qos > 0) pos += 2 // packet identifier

  const propLen = readVarInt(pkt, pos)
  if (!propLen) return null
  let i = propLen.next
  const propEnd = Math.min(pktEnd, propLen.next + propLen.value)
  const userProps: Record<string, string> = {}

  while (i < propEnd) {
    const id = pkt[i++]
    if (id === 0x26) {
      if (i + 2 > propEnd) break
      const kl = (pkt[i] << 8) | pkt[i + 1]
      const k = pkt.subarray(i + 2, i + 2 + kl).toString('utf8')
      i += 2 + kl
      if (i + 2 > propEnd) break
      const vl = (pkt[i] << 8) | pkt[i + 1]
      const v = pkt.subarray(i + 2, i + 2 + vl).toString('utf8')
      i += 2 + vl
      userProps[k] = v
    } else if (id === 0x03 || id === 0x08 || id === 0x09) {
      if (i + 2 > propEnd) break
      const l = (pkt[i] << 8) | pkt[i + 1]
      i += 2 + l
    } else if (id === 0x0b) {
      const subId = readVarInt(pkt, i)
      if (!subId) break
      i = subId.next
    } else if (id === 0x02) {
      i += 4
    } else if (id === 0x23) {
      i += 2
    } else {
      i += 1
    }
  }

  const payloadText = pkt.subarray(propEnd, pktEnd).toString('utf8')
  return { topic, userProps, payloadText }
}

/**
 * Lightweight zero-dependency MQTT 5.0 over TLS WebSocket session for
 * QQ Music Mobile App QR login (`wss://mu.y.qq.com/ws/handshake`, topic `management.qrcode_login/{qrcodeID}`).
 */
export class QQMusicMqttQrSession {
  readonly qrcodeID: string
  state: QQMqttQrState = {
    status: 'waiting',
    message: '请使用手机 QQ音乐 App 扫一扫登录'
  }

  private sock: Duplex | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private closed = false
  private wsBuf: Buffer = Buffer.alloc(0)
  private mqttBuf: Buffer = Buffer.alloc(0)

  constructor(qrcodeID: string) {
    this.qrcodeID = qrcodeID
  }

  start(): void {
    this.connectTo('wss://mu.y.qq.com:443/ws/handshake', 0)
  }

  close(): void {
    this.closed = true
    if (this.pingTimer) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
    if (this.sock) {
      try {
        this.sock.destroy()
      } catch {
        // ignore
      }
      this.sock = null
    }
  }

  private buildConnectPacket(): Buffer {
    const connProps = Buffer.concat([
      Buffer.from([0x15]),
      encMqttStr('pass'),
      encUserProp('tmeAppID', 'qqmusic'),
      encUserProp('business', 'management'),
      encUserProp('hashTag', this.qrcodeID),
      encUserProp('clientTag', 'management.user'),
      encUserProp('userID', this.qrcodeID)
    ])
    const body = Buffer.concat([
      encMqttStr('MQTT'),
      Buffer.from([5, 0x02, 0, 45]),
      encVarInt(connProps.length),
      connProps,
      encMqttStr('')
    ])
    return Buffer.concat([Buffer.from([0x10]), encVarInt(body.length), body])
  }

  private buildSubscribePacket(): Buffer {
    const subProps = Buffer.concat([
      encUserProp('authorization', 'tmelogin'),
      encUserProp('pubsub', 'unicast')
    ])
    const body = Buffer.concat([
      Buffer.from([0, 1]),
      encVarInt(subProps.length),
      subProps,
      encMqttStr(`management.qrcode_login/${this.qrcodeID}`),
      Buffer.from([0x00])
    ])
    return Buffer.concat([Buffer.from([0x82]), encVarInt(body.length), body])
  }

  private connectTo(wsUrl: string, depth: number): void {
    if (this.closed || depth > 3) return
    let parsed: URL
    try {
      parsed = new URL(wsUrl.startsWith('ws') ? wsUrl : `wss://${wsUrl}`)
    } catch {
      return
    }

    this.wsBuf = Buffer.alloc(0)
    this.mqttBuf = Buffer.alloc(0)

    const pathname =
      !parsed.pathname || parsed.pathname === '/' ? '/ws/handshake' : parsed.pathname

    const req = https.request({
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: `${pathname}${parsed.search}`,
      method: 'GET',
      headers: {
        Upgrade: 'websocket',
        Connection: 'Upgrade',
        'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Protocol': 'mqtt',
        Origin: 'https://y.qq.com',
        'User-Agent': QQ_UA
      }
    })

    req.on('upgrade', (_res, sock) => {
      if (this.closed) {
        sock.destroy()
        return
      }
      this.sock = sock
      sock.write(makeWsFrame(0x02, this.buildConnectPacket()))

      sock.on('data', (chunk: Buffer) => {
        if (this.closed) return
        this.wsBuf = Buffer.concat([this.wsBuf, chunk])
        this.drainWsFrames(depth)
      })

      sock.on('error', () => {
        // transient close handled by close event
      })

      sock.on('close', () => {
        if (this.pingTimer) {
          clearInterval(this.pingTimer)
          this.pingTimer = null
        }
      })
    })

    req.on('error', () => {
      if (!this.closed && this.state.status === 'waiting') {
        this.state = { status: 'error', message: 'QQ音乐 App 扫码通道连接异常，请刷新重试' }
      }
    })

    req.end()
  }

  private drainWsFrames(depth: number): void {
    while (this.wsBuf.length >= 2) {
      const b0 = this.wsBuf[0]
      const b1 = this.wsBuf[1]
      const opcode = b0 & 0x0f
      const masked = (b1 & 0x80) !== 0
      let payloadLen = b1 & 0x7f
      let offset = 2
      if (payloadLen === 126) {
        if (this.wsBuf.length < 4) return
        payloadLen = this.wsBuf.readUInt16BE(2)
        offset = 4
      } else if (payloadLen === 127) {
        if (this.wsBuf.length < 10) return
        payloadLen = Number(this.wsBuf.readBigUInt64BE(2))
        offset = 10
      }
      const maskLen = masked ? 4 : 0
      const frameEnd = offset + maskLen + payloadLen
      if (this.wsBuf.length < frameEnd) return

      let payload = this.wsBuf.subarray(offset + maskLen, frameEnd)
      if (masked) {
        const mask = this.wsBuf.subarray(offset, offset + 4)
        const unmasked = Buffer.alloc(payload.length)
        for (let i = 0; i < payload.length; i++) unmasked[i] = payload[i] ^ mask[i & 3]
        payload = unmasked
      }
      this.wsBuf = this.wsBuf.subarray(frameEnd)

      if (opcode === 0x09 && this.sock) {
        // Ping -> Pong
        this.sock.write(makeWsFrame(0x0a, payload))
      } else if (opcode === 0x08) {
        // Close
        return
      } else if (opcode === 0x02 || opcode === 0x01 || opcode === 0x00) {
        this.mqttBuf = Buffer.concat([this.mqttBuf, payload])
        this.drainMqttPackets(depth)
      }
    }
  }

  private drainMqttPackets(depth: number): void {
    while (this.mqttBuf.length >= 2) {
      const rem = readVarInt(this.mqttBuf, 1)
      if (!rem) return
      const totalLen = rem.next + rem.value
      if (this.mqttBuf.length < totalLen) return

      const pkt = this.mqttBuf.subarray(0, totalLen)
      this.mqttBuf = this.mqttBuf.subarray(totalLen)
      this.handleMqttPacket(pkt, depth)
    }
  }

  private handleMqttPacket(pkt: Buffer, depth: number): void {
    const pktType = pkt[0] >> 4

    if (pktType === 2) {
      // CONNACK — read reason code after variable-length remaining length header
      const rem = readVarInt(pkt, 1)
      const rc = rem && rem.next + 1 < pkt.length ? pkt[rem.next + 1] : pkt[3]
      if (rc === 0x9c || rc === 0x9d) {
        const ref = parseConnackServerRef(pkt)
        if (ref && this.sock) {
          this.sock.destroy()
          this.sock = null
          this.connectTo(ref, depth + 1)
          return
        }
      }
      if (rc === 0x00 && this.sock) {
        this.sock.write(makeWsFrame(0x02, this.buildSubscribePacket()))
        if (this.pingTimer) clearInterval(this.pingTimer)
        this.pingTimer = setInterval(() => {
          if (!this.closed && this.sock && !this.sock.destroyed) {
            this.sock.write(makeWsFrame(0x02, Buffer.from([0xc0, 0x00])))
          }
        }, 25_000)
      }
      return
    }

    if (pktType === 3) {
      // PUBLISH
      const pub = parsePublishPacket(pkt)
      if (!pub) return
      const msgType = pub.userProps.type || ''
      if (msgType === 'scanned') {
        this.state = {
          status: 'scanned',
          message: '扫码成功！请在手机上点击确认登录'
        }
        return
      }
      if (msgType === 'canceled' || msgType === 'timeout' || msgType === 'expired') {
        this.state = {
          status: 'expired',
          message: msgType === 'canceled' ? '已在手机端取消登录，请刷新二维码' : '二维码已过期，请刷新'
        }
        this.close()
        return
      }
      if (msgType === 'loginFailed') {
        this.state = {
          status: 'error',
          message: '登录授权失败，请刷新二维码重试'
        }
        this.close()
        return
      }
      if (
        msgType === 'cookies' ||
        pub.payloadText.includes('"cookies"') ||
        pub.payloadText.includes('"qqmusic_key"') ||
        pub.payloadText.includes('"qm_keyst"')
      ) {
        const extracted: Record<string, string> = {}
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const parsed = JSON.parse(pub.payloadText) as any
          const cookiesObj = parsed?.cookies ?? parsed
          if (cookiesObj && typeof cookiesObj === 'object') {
            for (const [k, v] of Object.entries(cookiesObj)) {
              if (typeof v === 'string' && v) {
                extracted[k] = v
              } else if (v && typeof v === 'object' && 'value' in (v as Record<string, unknown>)) {
                const val = (v as { value?: unknown }).value
                if (val !== undefined && val !== null && String(val)) {
                  extracted[k] = String(val)
                }
              }
            }
          }
        } catch {
          // fall back to regex extraction below
        }
        // Preserve exact 64-bit numeric uin/wxuin/musicid strings straight from raw JSON text
        for (const field of ['uin', 'wxuin', 'qqmusic_uin', 'musicid']) {
          const re = new RegExp(`"${field}"\\s*:\\s*(?:\\{[^}]*"value"\\s*:\\s*)?"?(\\d{5,22})"?`)
          const m = re.exec(pub.payloadText)
          if (m?.[1]) extracted[field] = m[1]
        }
        if (Object.keys(extracted).length > 0) {
          this.state = {
            status: 'confirmed',
            message: 'QQ音乐 App 扫码登录成功',
            cookies: extracted,
            rawPayload: pub.payloadText
          }
          this.close()
        }
      }
    }
  }
}

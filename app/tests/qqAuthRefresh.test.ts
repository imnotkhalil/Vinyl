import { describe, expect, it } from 'vitest'
import {
  BIG_UIN_SENTINEL,
  buildQQAuthCookieFromResponse,
  buildQQRefreshRequest,
  stringifyWithExactUin
} from '../src/main/providers/qqMusicProvider'

describe('QQ Music session refresh & exact 64-bit UIN serialization', () => {
  it('serializes 19-digit WeChat UIN without IEEE-754 precision loss', () => {
    const uin64 = '1152921504606846976'
    const json = stringifyWithExactUin({ comm: { uin: BIG_UIN_SENTINEL }, musicid: BIG_UIN_SENTINEL }, uin64)
    expect(json).toBe('{"comm":{"uin":1152921504606846976},"musicid":1152921504606846976}')
    expect(json).not.toContain('__QQ_EXACT_UIN__')
  })

  it('stores separate refresh_key, refresh_token, access_token, and builds WeChat refresh with loginMode=2', () => {
    const rawResp = JSON.stringify({
      code: 0,
      req: {
        code: 0,
        data: {
          musickey: 'W_X_test_key_001',
          str_musicid: '1152921504606846976',
          encryptUin: 'owCFoK6A7K6q',
          openid: 'wx_open_123',
          unionid: 'wx_union_456',
          refresh_key: 'rk_wechat_aaa',
          refresh_token: 'rt_wechat_bbb',
          musickeyCreateTime: 1798300000,
          keyExpiresIn: 259200,
          needRefreshKeyIn: 172800,
          loginType: 1
        }
      }
    })

    const { cookieMap, cookieHeader } = buildQQAuthCookieFromResponse(rawResp, [], 'wechat')
    expect(cookieMap.get('qqmusic_key')).toBe('W_X_test_key_001')
    expect(cookieMap.get('wxuin')).toBe('1152921504606846976')
    expect(cookieMap.get('refresh_key')).toBe('rk_wechat_aaa')
    expect(cookieMap.get('wxrefresh_token')).toBe('rt_wechat_bbb')
    expect(cookieMap.get('wxopenid')).toBe('wx_open_123')
    expect(cookieMap.get('wxunionid')).toBe('wx_union_456')
    expect(cookieMap.get('psrf_musickey_expires_in')).toBe('259200')
    expect(cookieMap.get('psrf_musickey_need_refresh_in')).toBe('172800')

    const req = buildQQRefreshRequest(cookieHeader)
    expect(req).not.toBeNull()
    expect(req!.mode).toBe('wechat')
    expect(req!.bodyText).toContain('"uin":1152921504606846976')

    const parsed = JSON.parse(req!.bodyText)
    expect(parsed.comm.tmeLoginType).toBe(1)
    expect(parsed.req.module).toBe('music.login.LoginServer')
    expect(parsed.req.method).toBe('Login')
    expect(parsed.req.param.loginMode).toBe(2)
    expect(parsed.req.param.str_musicid).toBe('1152921504606846976')
    expect(parsed.req.param.refresh_key).toBe('rk_wechat_aaa')
    expect(parsed.req.param.refresh_token).toBe('rt_wechat_bbb')
    expect(parsed.req.param.openid).toBe('wx_open_123')
    expect(parsed.req.param.unionid).toBe('wx_union_456')
    expect(parsed.req.param.musickey).toBe('W_X_test_key_001')
  })

  it('builds QQ Connect refresh payload with loginMode=2, numeric musicid, access_token, and expired_in', () => {
    const rawResp = JSON.stringify({
      code: 0,
      req: {
        code: 0,
        data: {
          musickey: 'Q_H_L_test_key_002',
          musicid: 284910234,
          openid: 'qq_open_789',
          access_token: 'qq_access_xyz',
          refresh_key: 'rk_qq_ccc',
          refresh_token: 'rt_qq_ddd',
          expired_at: 1805000000,
          loginType: 2
        }
      }
    })

    const { cookieHeader } = buildQQAuthCookieFromResponse(rawResp, [], 'qq')
    const req = buildQQRefreshRequest(cookieHeader)
    expect(req).not.toBeNull()
    expect(req!.mode).toBe('qq')

    const parsed = JSON.parse(req!.bodyText)
    expect(parsed.comm.tmeLoginType).toBe(2)
    expect(parsed.req.param.loginMode).toBe(2)
    expect(parsed.req.param.musicid).toBe(284910234)
    expect(parsed.req.param.access_token).toBe('qq_access_xyz')
    expect(parsed.req.param.refresh_key).toBe('rk_qq_ccc')
    expect(parsed.req.param.refresh_token).toBe('rt_qq_ddd')
    expect(parsed.req.param.expired_in).toBe(1805000000)
  })
})

import { describe, expect, it } from 'vitest'
import {
  findActiveLyricIndex,
  getLineVocalEndTime,
  isNonChineseLyrics,
  parseLrc,
  parseQrc,
  parseYrc
} from '../src/shared/lrcParser'

describe('lrcParser', () => {
  it('parses timestamps, multi-timestamps, HTML entities, and bilingual translations while ignoring // placeholders', () => {
    const raw = `
[ti:Style]
[00:10.50][01:10.00]Midnight
[00:14.20]You come and pick me up, I&apos;m ready
`
    const trans = `
[00:10.50]午夜时分
[00:14.25]你开车来接我 我准备好了
[01:10.00]//
`
    const lines = parseLrc(raw, trans)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toEqual({ time: 10.5, text: 'Midnight', translation: '午夜时分' })
    expect(lines[1].text).toBe("You come and pick me up, I'm ready")
    expect(lines[1].translation).toBe('你开车来接我 我准备好了')
    expect(lines[2].time).toBe(70)
    expect(lines[2].translation).toBeUndefined()
    expect(isNonChineseLyrics(lines)).toBe(true)
  })

  it('applies [offset:+/-ms] tags and blank stop timestamps as line endTime', () => {
    const raw = `
[offset:+500]
[00:05.00]First line
[00:08.00]
[00:25.00]After instrumental
`
    const lines = parseLrc(raw)
    expect(lines).toHaveLength(2)
    expect(lines[0].time).toBeCloseTo(4.5, 3)
    expect(lines[0].endTime).toBeCloseTo(7.5, 3)
    expect(getLineVocalEndTime(lines, 0, 120)).toBeCloseTo(7.5, 3)
    expect(lines[1].time).toBeCloseTo(24.5, 3)
  })

  it('parses NetEase verbatim YRC word timestamps and synced ytlrc translations', () => {
    const yrc = `
{"t":0,"c":[{"tx":"作词: Test"}]}
[1000,3200](1000,1000,0)Hello (2000,2200,0)world
[5000,2500](5000,1200,0)Good (6200,1300,0)night
`
    const ytlrc = `
[00:01.000]你好世界
[00:05.000]晚安
`
    const lines = parseYrc(yrc, ytlrc)
    expect(lines).toHaveLength(2)
    expect(lines[0].time).toBeCloseTo(1, 3)
    expect(lines[0].endTime).toBeCloseTo(4.2, 3)
    expect(lines[0].text).toBe('Hello world')
    expect(lines[0].translation).toBe('你好世界')
    expect(lines[0].words).toHaveLength(2)
    expect(lines[0].words?.[1]).toEqual({ time: 2, duration: 2.2, text: 'world' })
  })

  it('parses QQ Music verbatim QRC XML including parenthesized text', () => {
    const qrcXml = `<?xml version="1.0" encoding="utf-8"?>
<QrcInfos><LyricInfo LyricCount="1"><Lyric_1 LyricType="1" LyricContent="[offset:0]
[29264,3446]故(29264,390)事(29654,392)的(30046,448)((30494,100)花(30594,400))(30994,100)
" /></LyricInfo></QrcInfos>`
    const lines = parseQrc(qrcXml)
    expect(lines).toHaveLength(1)
    expect(lines[0].text).toBe('故事的(花)')
    expect(lines[0].time).toBeCloseTo(29.264, 3)
    expect(lines[0].words).toHaveLength(6)
    expect(lines[0].words?.[1]).toEqual({ time: 29.654, duration: 0.392, text: '事' })
  })

  it('preserves word spaces in English QRC lyrics and decodes &nbsp;', () => {
    const qrc = `[1000,2500]Look (1000,500)at&nbsp;(1500,500)me (2000,600)now(2600,700)`
    const lines = parseQrc(qrc)
    expect(lines).toHaveLength(1)
    expect(lines[0].text).toBe('Look at me now')
    expect(lines[0].words?.map((w) => w.text)).toEqual(['Look ', 'at ', 'me ', 'now'])
  })

  it('finds active lyric index via binary search', () => {
    const lines = [
      { time: 5, text: 'Line 1' },
      { time: 12, text: 'Line 2' },
      { time: 20, text: 'Line 3' }
    ]
    expect(findActiveLyricIndex(lines, 2)).toBe(-1)
    expect(findActiveLyricIndex(lines, 5.1)).toBe(0)
    expect(findActiveLyricIndex(lines, 15)).toBe(1)
    expect(findActiveLyricIndex(lines, 99)).toBe(2)
  })
})

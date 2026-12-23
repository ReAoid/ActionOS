import { describe, expect, it } from 'vitest'
import {
  formatDate,
  goalStatusLabel,
  recordStatusLabel,
  resultTone,
  resultLabel,
  shortResultLabel,
  statusTone,
  taskStatusLabel,
} from './format'

describe('共享展示映射', () => {
  it('始终区分 PENDING、未执行、0% 与正成果', () => {
    expect(recordStatusLabel('PENDING')).toBe('待确认')
    expect(resultLabel(null)).toBe('尚未确认')
    expect(resultLabel(0)).toContain('0%')
    expect(resultLabel(0)).toContain('尝试但无有效成果')
    expect(resultLabel('NOT_EXECUTED')).toContain('未执行')
    expect(shortResultLabel(100)).toBe('100%')
    expect(shortResultLabel('NOT_EXECUTED')).toBe('未执行')
  })

  it('状态中文文案与视觉语义 tone 保持明确', () => {
    expect(goalStatusLabel('PENDING_ACCEPTANCE')).toBe('待验收')
    expect(taskStatusLabel('IN_PROGRESS')).toBe('进行中')
    expect(statusTone('ACTIVE')).toBe('active')
    expect(statusTone('IN_PROGRESS')).toBe('active')
    expect(statusTone('PENDING')).toBe('pending')
    expect(statusTone('CONFIRMED')).toBe('success')
    expect(statusTone('ON_HOLD')).toBe('warning')
    expect(statusTone('TERMINATED')).toBe('danger')
    expect(statusTone('CANCELLED')).toBe('danger')
  })

  it('执行结果 tone 区分待确认、0% 受阻、未执行与正成果', () => {
    expect(resultTone(null)).toBe('pending')
    expect(resultTone(0)).toBe('warning')
    expect(resultTone('NOT_EXECUTED')).toBe('neutral')
    expect(resultTone(30)).toBe('success')
    expect(resultTone(60)).toBe('success')
    expect(resultTone(100)).toBe('success')
  })

  it('业务日期按本地 YYYY-MM-DD 展示，不当作时区时间戳转换', () => {
    expect(formatDate('2026-12-20')).toBe('2026年12月20日')
    expect(formatDate(null)).toBe('未设置')
  })
})

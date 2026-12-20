import { z } from 'zod'

export const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max)

export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year!, month! - 1, day!))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day
  )
}

export const dateStringSchema = z
  .string()
  .refine(isValidDateString, { message: '必须是有效的 YYYY-MM-DD 业务日期' })
export const nullableDateSchema = dateStringSchema.nullable().optional()
export const idSchema = z.string().trim().min(1).max(100)
export const criteriaSchema = z.array(trimmed(1, 500)).min(1).max(50)
export const optionalCriteriaSchema = z.array(z.string().trim().min(1).max(500)).max(50).default([])

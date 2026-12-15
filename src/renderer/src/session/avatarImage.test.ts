import { describe, expect, it } from 'vitest'
import { avatarImageUrl } from './avatarImage'

describe('avatarImageUrl', () => {
  it('keeps an http or https picture url', () => {
    expect(avatarImageUrl('https://cdn.example/a.png')).toBe('https://cdn.example/a.png')
    expect(avatarImageUrl(' http://cdn.example/a.png ')).toBe('http://cdn.example/a.png')
  })

  it('drops missing and unsafe values', () => {
    expect(avatarImageUrl(null)).toBeUndefined()
    expect(avatarImageUrl('')).toBeUndefined()
    expect(avatarImageUrl('not a url')).toBeUndefined()
    expect(avatarImageUrl('javascript:alert(1)')).toBeUndefined()
    expect(avatarImageUrl('https://user:pass@cdn.example/a.png')).toBeUndefined()
  })
})

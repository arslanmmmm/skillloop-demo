import { supabase } from './supabaseClient.js'

// Profile pictures live in the private Storage bucket `avatars` at
// <user_id>/avatar.<ext> (migration 012). profiles.avatar_url holds that path
// plus ?v=<time>, so a new picture never shows an old cached one.
const BUCKET = 'avatars'
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024
const AVATAR_SIZE = 256
const QUALITY = 0.85
const EXTENSIONS = ['jpg', 'png', 'webp']
const SIGNED_URL_SECONDS = 60 * 60
// Ask for a new link 5 minutes before the old one stops working.
const SIGNED_URL_MARGIN_MS = 5 * 60 * 1000

// friendlyError shows P0001 messages as they are.
function studentError(message) {
  return Object.assign(new Error(message), { code: 'P0001' })
}

function canvasToBlob(canvas, type) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY))
}

// Checks the file, crops the middle square and shrinks it to at most
// 256×256. Drawing it again also drops hidden photo data such as GPS location.
export async function prepareAvatar(file) {
  if (!file || !AVATAR_TYPES.includes(file.type)) {
    throw studentError('Choose a JPG, PNG or WebP picture. GIFs and videos are not allowed.')
  }
  if (file.size > AVATAR_MAX_BYTES) {
    throw studentError('This picture is bigger than 2 MB. Choose a smaller one.')
  }

  let bitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw studentError('This file could not be opened as a picture. Try another one.')
  }
  const side = Math.min(bitmap.width, bitmap.height)
  const size = Math.min(AVATAR_SIZE, side)
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  // White behind see-through PNGs (JPEG has no transparency).
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, size, size)
  context.imageSmoothingQuality = 'high'
  context.drawImage(
    bitmap,
    (bitmap.width - side) / 2,
    (bitmap.height - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size,
  )
  bitmap.close()

  // Older iPhones cannot make WebP; they get JPEG instead.
  let blob = await canvasToBlob(canvas, 'image/webp')
  if (!blob || blob.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg')
  if (!blob) throw studentError('This picture could not be prepared. Try another one.')
  return { blob, type: blob.type, ext: blob.type === 'image/webp' ? 'webp' : 'jpg' }
}

function allPaths(userId) {
  return EXTENSIONS.map((ext) => `${userId}/avatar.${ext}`)
}

// Uploads my picture and saves it on my profile. Returns the new avatar_url.
export async function uploadMyAvatar(userId, file) {
  const { blob, type, ext } = await prepareAvatar(file)
  const path = `${userId}/avatar.${ext}`
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { upsert: true, contentType: type, cacheControl: '3600' })
  if (uploadError) throw uploadError

  const avatarUrl = `${path}?v=${Date.now()}`
  const { error: saveError } = await supabase
    .from('profiles')
    .update({ avatar_url: avatarUrl })
    .eq('id', userId)
  if (saveError) throw saveError

  // A picture saved earlier with another extension is no longer used.
  const old = allPaths(userId).filter((item) => item !== path)
  const { error: cleanupError } = await supabase.storage.from(BUCKET).remove(old)
  if (cleanupError) console.error('[SkillLoop] old avatar cleanup', cleanupError)
  return avatarUrl
}

// Back to initials: delete the file first, then clear the profile. If the
// delete fails nothing has changed, so the student sees the error and the
// Remove button still works (it is never "removed" while the file is kept).
export async function removeMyAvatar(userId) {
  const { error: removeError } = await supabase.storage.from(BUCKET).remove(allPaths(userId))
  if (removeError) throw removeError
  const { error } = await supabase.from('profiles').update({ avatar_url: null }).eq('id', userId)
  if (error) throw error
}

// Teachers (students' pictures) and admins (anyone's). The database refuses
// everyone else. The file goes first, so it cannot be put back on the profile.
export async function moderateRemoveAvatar(userId) {
  const { error: removeError } = await supabase.storage.from(BUCKET).remove(allPaths(userId))
  if (removeError) throw removeError
  const { error } = await supabase.rpc('remove_avatar', { target: userId })
  if (error) throw error
}

// --- Signed links -----------------------------------------------------------
// The bucket is private, so each picture needs a short-lived signed link.
// Requests made during one render are sent together as one request.

const links = new Map() // avatar_url -> { url, expiresAt }; url null = failed
const waiting = new Set()
const listeners = new Set()
let flushTimer = null

function storagePath(avatarUrl) {
  return avatarUrl.split('?')[0]
}

// A failed link is retried soon instead of hiding pictures for an hour.
const FAILED_RETRY_MS = 15 * 1000

async function flush() {
  flushTimer = null
  const keys = [...waiting]
  waiting.clear()
  if (keys.length === 0) return
  const paths = [...new Set(keys.map(storagePath))]
  let data = null
  try {
    const result = await supabase.storage.from(BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS)
    if (result.error) console.error('[SkillLoop] avatar links', result.error)
    data = result.data
  } catch (err) {
    console.error('[SkillLoop] avatar links', err)
  }
  for (const item of data ?? []) {
    if (item.error) console.error('[SkillLoop] avatar link', item.path, item.error)
  }
  const byPath = new Map((data ?? []).map((item) => [item.path, item.error ? null : item.signedUrl]))
  const now = Date.now()
  for (const key of keys) {
    const url = byPath.get(storagePath(key)) ?? null
    const expiresAt = url
      ? now + SIGNED_URL_SECONDS * 1000 - SIGNED_URL_MARGIN_MS
      : now + FAILED_RETRY_MS
    links.set(key, { url, expiresAt })
  }
  for (const listener of listeners) listener()
}

export function requestAvatarLink(avatarUrl) {
  if (!avatarUrl) return
  const known = links.get(avatarUrl)
  if (known && known.expiresAt > Date.now()) return
  waiting.add(avatarUrl)
  if (!flushTimer) flushTimer = window.setTimeout(flush, 0)
}

// The picture did not load (e.g. the link expired while the page stayed
// open): forget that link and ask for a new one. If another avatar already
// got a newer link, keep it (no flicker back to initials).
export function renewAvatarLink(avatarUrl, failedLink) {
  if (!avatarUrl || links.get(avatarUrl)?.url !== failedLink) return
  links.delete(avatarUrl)
  requestAvatarLink(avatarUrl)
}

export const AVATAR_RETRY_MS = FAILED_RETRY_MS + 1000

export function avatarLink(avatarUrl) {
  return avatarUrl ? (links.get(avatarUrl)?.url ?? null) : null
}

export function subscribeAvatarLinks(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

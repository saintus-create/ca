// Shared provider credentials are a deployment decision, not an anonymous
// entitlement. Local development keeps the original behavior. A public
// production deployment defaults to caller-owned keys and the offline corpus.
export function serverKeysAllowed(): boolean {
  return process.env.CA_ENABLE_SHARED_KEYS === 'true' ||
    (process.env.NODE_ENV !== 'production' && process.env.CA_ENABLE_SHARED_KEYS !== 'false')
}

export function publicServerKey(name: string): string | undefined {
  return serverKeysAllowed() ? process.env[name]?.trim() || undefined : undefined
}

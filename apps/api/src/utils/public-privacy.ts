/**
 * What other students may see of someone else's account and projects.
 *
 * The app is used by children, so anything shown to people other than the
 * owner is trimmed: a first name and last initial instead of the full name,
 * and no webcam pictures from Image AI models.
 */

/** "Riya Sharma" → "Riya S.", "Riya" → "Riya". */
export function publicName(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Student';
  const first = parts[0] as string;
  const last = parts.length > 1 ? (parts[parts.length - 1] as string) : '';
  return last ? `${first} ${last.charAt(0).toUpperCase()}.` : first;
}

/**
 * Image AI projects keep small webcam pictures of each class (`aiThumbnails`)
 * so the owner can see what they trained on. They are only for the owner:
 * remove them from a project that someone else opens or copies. The trained
 * model itself (`aiDataset`) is numbers, not pictures, and still works.
 *
 * blockState is stored either as a JSON string or as a JSON value; legacy
 * projects hold a plain XML string. Anything that is not a JSON object is
 * returned unchanged.
 */
export function stripPrivateMedia<T>(blockState: T): T {
  if (blockState === null || blockState === undefined) return blockState;

  if (typeof blockState === 'string') {
    const trimmed = blockState.trimStart();
    if (!trimmed.startsWith('{')) return blockState;
    try {
      const parsed = JSON.parse(blockState) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return blockState;
      if (!('aiThumbnails' in parsed)) return blockState;
      const { aiThumbnails: _removed, ...rest } = parsed as Record<string, unknown>;
      return JSON.stringify(rest) as T;
    } catch {
      return blockState;
    }
  }

  if (typeof blockState === 'object' && !Array.isArray(blockState)) {
    if (!('aiThumbnails' in (blockState as object))) return blockState;
    const { aiThumbnails: _removed, ...rest } = blockState as Record<string, unknown>;
    return rest as T;
  }

  return blockState;
}

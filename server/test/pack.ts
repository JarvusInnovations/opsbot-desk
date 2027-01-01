/** A page as an upload, in the form `src/pages.ts` takes apart. For the browser tests as well. */
export function packed(
  title: string,
  files: Record<string, string | Uint8Array>,
  list: object = {},
): Buffer<ArrayBuffer> {
  const all = Object.entries(files).map(([path, body]) => ({ path, body: Buffer.from(body) }));
  const head = {
    title,
    files: all.map(({ path, body }) => ({ path, size: body.length })),
    ...list,
  };
  return Buffer.concat([
    Buffer.from(`${JSON.stringify(head)}\n`),
    ...all.map(({ body }) => body),
  ]) as Buffer<ArrayBuffer>;
}

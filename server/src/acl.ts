import { FFIType, dlopen, ptr } from "bun:ffi";

/*
 * Whether a file carries an access control list. The mode does not say who a list lets in, only how
 * far at most, so a file others may write through one cannot be judged by its mode.
 */

const open = () =>
  dlopen("libc.so.6", {
    listxattr: { args: ["ptr", "ptr", "usize"], returns: FFIType.i64_fast },
  }).symbols.listxattr;
let listxattr: ReturnType<typeof open> | undefined;

/** True also when it cannot be told. */
export function mayCarryAcl(path: string): boolean {
  try {
    listxattr ??= open();
    const name = Buffer.from(`${path}\0`);
    const size = Number(listxattr(ptr(name), null, 0));
    if (size === 0) return false;
    if (size < 0) return true;
    const list = Buffer.alloc(size);
    const read = Number(listxattr(ptr(name), ptr(list), size));
    return read < 0 || /acl/i.test(list.toString("latin1", 0, read));
  } catch {
    return true;
  }
}

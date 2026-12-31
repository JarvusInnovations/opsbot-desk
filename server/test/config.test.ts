import { describe, expect, test } from "bun:test";
import { resolveConfig } from "../src/config.ts";

const PERSON = { DESK_ALLOWED_IDENTITY: "sam@example.com" };

describe("sign-in", () => {
  test("refuses to start when neither mode is chosen, naming both", () => {
    expect(() => resolveConfig({})).toThrow(/DESK_ALLOWED_IDENTITY.*DESK_DEV=1/s);
  });
  test("refuses to start when both are chosen", () => {
    expect(() => resolveConfig({ ...PERSON, DESK_DEV: "1" })).toThrow(/both set/);
  });
  test("refuses the development mode inside a service unit", () => {
    expect(() => resolveConfig({ DESK_DEV: "1", OPSBOT_HOOK: "monitor" })).toThrow(
      /unit the kit runs/,
    );
  });
  test("refuses a mistyped development flag instead of guessing", () => {
    expect(() => resolveConfig({ DESK_DEV: "ture" })).toThrow(/DESK_DEV must be/);
  });
  test("development mode is off by default", () => {
    expect(resolveConfig(PERSON).auth).toEqual({
      kind: "proxy",
      identityHeader: "tailscale-user-login",
      nameHeader: "tailscale-user-name",
      allowed: "sam@example.com",
    });
  });
  test("the header names are settings", () => {
    const { auth } = resolveConfig({ ...PERSON, DESK_IDENTITY_HEADER: "X-Who" });
    expect(auth).toMatchObject({ identityHeader: "x-who" });
  });
});

describe("values", () => {
  test("only a loopback address may be bound", () => {
    expect(resolveConfig(PERSON).host).toBe("127.0.0.1");
    expect(() => resolveConfig({ ...PERSON, DESK_HOST: "0.0.0.0" })).toThrow(/loopback/);
  });
  test.each([
    ["DESK_PORT", "80a"],
    ["DESK_PORT", "70000"],
    ["DESK_NIGHTLY_AT", "25:00"],
    ["DESK_MAX_ATTACHMENT_MB", "0"],
    ["DESK_PUSH_CONTACT", "nobody"],
    ["DESK_LOG_LEVEL", "loud"],
  ])("%s=%s stops the server and names the setting", (name, value) => {
    expect(() => resolveConfig({ ...PERSON, [name]: value })).toThrow(name);
  });
  test("the nightly time is minutes after midnight", () => {
    expect(resolveConfig({ ...PERSON, DESK_NIGHTLY_AT: "4:05" }).nightlyAt).toBe(245);
  });
});

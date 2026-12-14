import { describe, expect, it } from "vitest";
import { isOAuthAvatarUrl } from "./fetch-image";

describe("isOAuthAvatarUrl (#183)", () => {
  it("allows only https provider avatar hosts", () => {
    expect(isOAuthAvatarUrl("https://lh3.googleusercontent.com/a/abc")).toBe(true);
    expect(isOAuthAvatarUrl("https://avatars.githubusercontent.com/u/1")).toBe(true);
  });

  it("refuses internal, non-https, credentialed and look-alike URLs", () => {
    for (const url of [
      "http://127.0.0.1:8080/latest/meta-data/",
      "http://169.254.169.254/latest/meta-data/",
      "http://lh3.googleusercontent.com/a/abc",
      "https://lh3.googleusercontent.com:8443/a",
      "https://user:pw@avatars.githubusercontent.com/u/1",
      "https://avatars.githubusercontent.com.evil.example/u/1",
      "file:///etc/passwd",
      "not a url",
    ]) expect(isOAuthAvatarUrl(url), url).toBe(false);
  });
});

const tokenKey = (code: string) => `doodle:token:${code}`;
const lastRoomKey = "doodle:lastRoomCode";
const proofKey = (code: string) => `doodle:proof:${code}`;

function read(storage: "localStorage" | "sessionStorage", key: string) {
  try {
    return window[storage].getItem(key);
  } catch {
    return null;
  }
}

function write(storage: "localStorage" | "sessionStorage", key: string, value: string | null) {
  try {
    if (value === null) window[storage].removeItem(key);
    else window[storage].setItem(key, value);
  } catch {
    // The active socket can still play if browser storage is unavailable.
  }
}

export function loadCredentials(code: string) {
  const token = read("sessionStorage", tokenKey(code));
  const proof = read("sessionStorage", proofKey(code));
  write("sessionStorage", proofKey(code), null);
  return token ? { token, proof } : null;
}

export function saveSession(code: string, nickname: string, token: string) {
  write("sessionStorage", tokenKey(code), token);
  write("sessionStorage", proofKey(code), null);
  write("sessionStorage", lastRoomKey, code);
  write("localStorage", lastRoomKey, code);
  write("localStorage", "doodle:nickname", nickname);
}

export function saveProof(code: string, proof: string | null) {
  write("sessionStorage", proofKey(code), proof);
}

export function clearCredentials(code: string) {
  write("sessionStorage", tokenKey(code), null);
  saveProof(code, null);
  if (read("sessionStorage", lastRoomKey) === code) write("sessionStorage", lastRoomKey, null);
  if (read("localStorage", lastRoomKey) === code) write("localStorage", lastRoomKey, null);
}

export const rememberedNickname = () => read("localStorage", "doodle:nickname") ?? "";
export function lastRoomCode() {
  const code = read("sessionStorage", lastRoomKey) ?? read("localStorage", lastRoomKey);
  return code && read("sessionStorage", tokenKey(code)) ? code : null;
}

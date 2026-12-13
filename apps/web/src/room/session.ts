const tokenKey = (code: string) => `doodle:token:${code}`;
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
  write("localStorage", "doodle:lastRoomCode", code);
  write("localStorage", "doodle:nickname", nickname);
}

export function saveProof(code: string, proof: string | null) {
  write("sessionStorage", proofKey(code), proof);
}

export function clearCredentials(code: string) {
  write("sessionStorage", tokenKey(code), null);
  saveProof(code, null);
}

export const rememberedNickname = () => read("localStorage", "doodle:nickname") ?? "";
export const lastRoomCode = () => read("localStorage", "doodle:lastRoomCode");

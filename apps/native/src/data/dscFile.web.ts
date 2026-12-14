const MAX_BYTES = 100_000;

/** Pick a .pfx/.p12 certificate (doc 37, T17) as base64. */
export function pickDscFile(): Promise<{
  name: string;
  base64: string;
} | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".pfx,.p12,application/x-pkcs12";
    input.oncancel = () => resolve(null);
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        if (!/\.(pfx|p12)$/i.test(file.name))
          throw new Error("Choose a .pfx or .p12 file.");
        if (file.size < 1 || file.size > MAX_BYTES)
          throw new Error("Choose a certificate file under 100 KB.");
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        resolve({ name: file.name, base64: btoa(binary) });
      } catch (error) {
        reject(error);
      }
    };
    input.click();
  });
}

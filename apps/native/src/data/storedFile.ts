import type { File } from "expo-file-system";

/** The published file, or its staged copy when the last publish was cut short. Empty files hold nothing. */
export const storedFile = (published: File, next: File) =>
  [published, next].find((file) => file.exists && file.size > 0) ?? null;

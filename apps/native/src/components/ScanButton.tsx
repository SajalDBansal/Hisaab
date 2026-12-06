import { createElement, useEffect, useRef, useState } from "react";
import { Modal, View } from "react-native";
import { IconButton } from "./Button";
import { Txt } from "./Txt";
import { showError } from "./Toast";
import { colors, space } from "@/theme";

type Detector = {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
};
type DetectorClass = new (options?: { formats?: string[] }) => Detector;

/**
 * Scan a barcode with the camera (doc 37, T34). Web: the browser's
 * BarcodeDetector where it exists (Chrome on Android, Edge); elsewhere the
 * button says to type the code instead. The phone app uses expo-camera
 * (ScanButton.native.tsx).
 */
export function ScanButton({ onScan }: { onScan: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const video = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const Detect = (globalThis as { BarcodeDetector?: DetectorClass })
      .BarcodeDetector;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let done = false;
    const stop = () => {
      done = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (done) return stop();
        const el = video.current!;
        el.srcObject = stream;
        await el.play();
        const detector = new Detect!();
        timer = setInterval(async () => {
          const [hit] = await detector.detect(el).catch(() => []);
          if (hit?.rawValue && !done) {
            stop();
            setOpen(false);
            onScan(hit.rawValue);
          }
        }, 300);
      } catch (error) {
        stop();
        setOpen(false);
        showError("Couldn't use the camera", error);
      }
    })();
    return stop;
  }, [open, onScan]);
  return (
    <>
      <IconButton
        icon="camera"
        label="Scan barcode with the camera"
        onPress={() => {
          if (
            !("BarcodeDetector" in globalThis) ||
            !navigator.mediaDevices?.getUserMedia
          )
            return showError(
              "Can't scan here",
              "This browser can't read barcodes. Type the code, or use a USB scanner.",
            );
          setOpen(true);
        }}
      />
      <Modal visible={open} transparent onRequestClose={() => setOpen(false)}>
        <View
          style={{
            flex: 1,
            backgroundColor: "rgba(0,0,0,0.85)",
            justifyContent: "center",
            padding: space.md,
            gap: space.md,
          }}
        >
          {createElement("video", {
            ref: video,
            muted: true,
            playsInline: true,
            style: { width: "100%", borderRadius: 12 },
          })}
          <Txt style={{ color: colors.onDark, textAlign: "center" }}>
            Point the camera at the barcode
          </Txt>
          <IconButton
            icon="x"
            label="Stop scanning"
            onPress={() => setOpen(false)}
          />
        </View>
      </Modal>
    </>
  );
}

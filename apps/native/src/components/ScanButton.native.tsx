import { CameraView, useCameraPermissions } from "expo-camera";
import { useRef, useState } from "react";
import { Modal, View } from "react-native";
import { IconButton } from "./Button";
import { Txt } from "./Txt";
import { showError } from "./Toast";
import { colors, space } from "@/theme";

/** Scan a barcode with the phone's camera (doc 37, T34), via expo-camera. */
export function ScanButton({ onScan }: { onScan: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const [permission, ask] = useCameraPermissions();
  const done = useRef(false);
  return (
    <>
      <IconButton
        icon="camera"
        label="Scan barcode with the camera"
        onPress={async () => {
          const granted = permission?.granted || (await ask()).granted;
          if (!granted)
            return showError(
              "Camera not allowed",
              "Allow the camera in the phone's settings, or type the code.",
            );
          done.current = false;
          setOpen(true);
        }}
      />
      <Modal visible={open} onRequestClose={() => setOpen(false)}>
        <View
          style={{
            flex: 1,
            backgroundColor: colors.surfaceDark,
            padding: space.md,
            gap: space.md,
            justifyContent: "center",
          }}
        >
          <CameraView
            style={{ width: "100%", aspectRatio: 3 / 4 }}
            facing="back"
            barcodeScannerSettings={{
              barcodeTypes: [
                "ean13",
                "ean8",
                "upc_a",
                "upc_e",
                "code128",
                "code39",
                "qr",
              ],
            }}
            onBarcodeScanned={({ data }) => {
              if (done.current || !data) return;
              done.current = true;
              setOpen(false);
              onScan(data);
            }}
          />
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

import { Platform } from "react-native";

// Hermes on Android builds a new Java collator for every localeCompare, so sorting
// a few thousand entries holds up the app for seconds. One shared collator gives
// the same order: the language defines localeCompare(b) as Intl.Collator().compare.
if (Platform.OS === "android") {
  const original = String.prototype.localeCompare;
  const { compare } = new Intl.Collator();
  String.prototype.localeCompare = function (that, locales?, options?) {
    if (locales !== undefined || options !== undefined)
      return original.call(
        this,
        that,
        locales as string,
        options as Intl.CollatorOptions,
      );
    const left = String(this);
    const right = String(that);
    return left === right ? 0 : compare(left, right);
  };
}

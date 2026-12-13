// Touch browsers can defer user activation until pointerup. Retry that first
// pulse once, and never vibrate on scroll cancellation, hover or page load.
export function touchFeedback() {
  let last: number | undefined;
  let pending = false;
  function pulse() {
    if (!navigator.vibrate || document.hidden) return false;
    if (navigator.userActivation?.hasBeenActive === false) return true;
    try {
      return !navigator.vibrate(28);
    } catch {
      return false;
    }
  }
  return {
    at(index: number) {
      if (!Number.isInteger(index) || last === index) return;
      last = index;
      pending = pulse();
    },
    end(cancel = false) {
      if (!cancel && pending) pulse();
      pending = false;
      last = undefined;
    },
  };
}

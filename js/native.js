// Set when iGo runs inside its own iPhone app (ios/iGo.swift) instead of a browser.
export const native = window.IGO_NATIVE || null;
export const APP_SCHEME = 'igoapp';

// Google refuses to sign in inside an app's web view, so the app opens iOS's own sign-in sheet.
// Returns the address Google came back to, or '' if the sheet was closed.
export const nativeAuth = url => window.webkit.messageHandlers.igo.postMessage({ type: 'auth', url });

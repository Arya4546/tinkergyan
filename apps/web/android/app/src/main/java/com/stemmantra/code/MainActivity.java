package com.stemmantra.code;

import android.os.Bundle;
import android.webkit.CookieManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // USB boards: the WebView has no Web Serial/WebUSB (see UsbBridgePlugin).
        registerPlugin(UsbBridgePlugin.class);
        super.onCreate(savedInstanceState);
        // The app's pages are served from https://localhost but the API is
        // https://code.stemmantra.com, so the sign-in (refresh token) cookie is a
        // cross-site cookie. Android's WebView blocks those by default, which
        // would sign students out every time their short session token expires.
        CookieManager.getInstance().setAcceptThirdPartyCookies(getBridge().getWebView(), true);
    }

    @Override
    public void onPause() {
        super.onPause();
        // Save cookies to disk now, so closing the app doesn't lose the sign-in.
        CookieManager.getInstance().flush();
    }
}

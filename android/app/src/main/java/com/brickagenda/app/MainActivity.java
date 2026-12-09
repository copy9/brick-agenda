package com.brickagenda.app;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        handleShare(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleShare(intent);
    }

    // Quando o usuário toca em "Compartilhar > Brick Agenda" num anúncio, manda o link para a tela de cadastro
    private void handleShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null || text.isEmpty()) return;
        final String js = "window.__brickShared=" + JSONObject.quote(text) + ";window.brickReceiveShare&&window.brickReceiveShare(window.__brickShared);";
        Handler h = new Handler(Looper.getMainLooper());
        for (int delay : new int[] {600, 1800, 4000}) {
            h.postDelayed(() -> {
                if (getBridge() == null) return;
                WebView w = getBridge().getWebView();
                if (w != null) w.evaluateJavascript(js, null);
            }, delay);
        }
        intent.setAction(null);
    }
}

package com.savvylens.can;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Capacitor plugins must be registered before super.onCreate(),
        // because BridgeActivity.onCreate() initializes and locks the Bridge.
        registerPlugin(GvretTcpPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

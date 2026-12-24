package com.mmc.missilecommand;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LanMultiplayerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

package com.example.jifunzeai;

import android.app.Service;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.util.Log;

public class ScoreSyncService extends Service {
    private static final String TAG = "ScoreSyncService";
    private Handler handler = new Handler();
    private Runnable syncRunnable;
    // 30 minutes in milliseconds (30 * 60 * 1000)
    private static final long SYNC_INTERVAL = 1800000;

    @Override
    public void onCreate() {
        super.onCreate();
        syncRunnable = new Runnable() {
            @Override
            public void run() {
                Log.d(TAG, "Syncing CBC scores with NEMIS API...");
                // Re-run this runnable after 30 minutes
                handler.postDelayed(this, SYNC_INTERVAL);
            }
        };
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.d(TAG, "Sync Service Started");
        handler.post(syncRunnable);
        return START_STICKY; // Ensures service restarts if killed by system
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        handler.removeCallbacks(syncRunnable);
        Log.d(TAG, "Sync Service Stopped");
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
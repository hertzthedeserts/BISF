package com.example.myapplication;

import android.app.Service;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.util.Log;

public class ScoreSyncService extends Service {
    private static final String TAG = "ScoreSyncService";
    private Handler handler = new Handler();
    private Runnable syncRunnable = new Runnable() {
        @Override
        public void run() {
            Log.d(TAG, "Syncing CBC scores...");
            // Schedule the next execution in 30 minutes
            handler.postDelayed(this, 30 * 60 * 1000);
        }
    };

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.d(TAG, "Service started. Initial sync...");
        handler.post(syncRunnable);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        handler.removeCallbacks(syncRunnable);
        Log.d(TAG, "Service destroyed.");
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

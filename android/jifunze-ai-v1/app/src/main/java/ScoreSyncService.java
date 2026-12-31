package com.example.jifunzeai;  // Adjust if your package is different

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
            // TODO: Add NEMIS API sync logic here (e.g., using Retrofit or Volley for HTTP requests)

            // Reschedule every 30 minutes
            handler.postDelayed(this, 30 * 60 * 1000);
        }
    };

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.d(TAG, "Syncing CBC scores...");  // Initial log
        // TODO: Initial NEMIS API sync here

        // Start timer for repeats
        handler.postDelayed(syncRunnable, 30 * 60 * 1000);
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(syncRunnable);
        super.onDestroy();
    }
}
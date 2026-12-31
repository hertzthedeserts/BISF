package com.example.myapplication;

import android.content.Intent;
import android.os.Bundle;
import androidx.appcompat.app.AppCompatActivity;

public class QuizActivity extends AppCompatActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_quiz); // Assuming layout exists or will be created

        // Start ScoreSyncService
        Intent serviceIntent = new Intent(this, ScoreSyncService.class);
        startService(serviceIntent);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        // Stop ScoreSyncService
        Intent serviceIntent = new Intent(this, ScoreSyncService.class);
        stopService(serviceIntent);
    }
}

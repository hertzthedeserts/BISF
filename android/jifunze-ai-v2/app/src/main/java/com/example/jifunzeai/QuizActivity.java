package com.example.jifunzeai;

import android.content.Intent;
import android.os.Bundle;
import androidx.appcompat.app.AppCompatActivity;

public class QuizActivity extends AppCompatActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // This links to your UI screen
        setContentView(R.layout.activity_quiz);

        // START THE SERVICE (Starts the 30-min timer)
        Intent serviceIntent = new Intent(this, ScoreSyncService.class);
        startService(serviceIntent);
    }

    @Override
    protected void onDestroy() {
        // STOP THE SERVICE (Cleans up when app closes)
        Intent serviceIntent = new Intent(this, ScoreSyncService.class);
        stopService(serviceIntent);
        super.onDestroy();
    }
}
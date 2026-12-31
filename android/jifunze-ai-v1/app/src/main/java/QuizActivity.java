package com.example.jifunzeai;  // Adjust if your package is different

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

public class QuizActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_quiz);  // Link to your quiz UI layout
        // TODO: Add code here for displaying quiz questions (e.g., TextViews, Buttons)

        // Start the background service
        Intent intent = new Intent(this, ScoreSyncService.class);
        startService(intent);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        // Stop the background service
        Intent intent = new Intent(this, ScoreSyncService.class);
        stopService(intent);
    }
}
-- Student Management System - MySQL schema
-- Run with:  mysql -u root -p < schema.sql
-- (The Python app also creates this automatically on first run.)

CREATE DATABASE IF NOT EXISTS student_db;
USE student_db;

CREATE TABLE IF NOT EXISTS students (
    student_id  INT AUTO_INCREMENT PRIMARY KEY,
    first_name  VARCHAR(50)  NOT NULL,
    last_name   VARCHAR(50)  NOT NULL,
    gender      ENUM('Male', 'Female', 'Other') NOT NULL,
    email       VARCHAR(100) NOT NULL UNIQUE,
    phone       VARCHAR(20),
    course      VARCHAR(100) NOT NULL,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Optional sample data
INSERT IGNORE INTO students (first_name, last_name, gender, email, phone, course) VALUES
('Alice', 'Uwase',  'Female', 'alice.uwase@example.com', '0788000001', 'Computer Science'),
('Brian', 'Mugisha','Male',   'brian.mugisha@example.com','0788000002', 'Information Technology'),
('Claire','Ineza',  'Female', 'claire.ineza@example.com','0788000003', 'Software Engineering');

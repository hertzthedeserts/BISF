# Student Management System

A desktop application built with **Python Tkinter** (GUI) and **MySQL Server** (database).

## Features
| Requirement | How to use it |
|---|---|
| Add new student records | Fill in the form → **Add Student** |
| View all student records | Records load on startup; **View All** reloads them (Search filters by name, email, course or ID) |
| Update a student's course | Click a row → change **Course** → **Update Course** |
| Delete a student record | Click a row → **Delete Student** → confirm |

## Files
- `student_management.py` – the application (DB layer `StudentDB` + GUI `StudentApp`)
- `schema.sql` – database/table creation script with sample data
- `requirements.txt` – Python dependency

## Setup
1. Install and start **MySQL Server** (8.x recommended).
2. Install the Python connector:
   ```
   pip install -r requirements.txt
   ```
3. (Optional) Create the database with sample data:
   ```
   mysql -u root -p < schema.sql
   ```
   The app also creates the `student_db` database and `students` table automatically on first run.
4. Set your MySQL credentials: copy `config.example.ini` to `config.ini` and enter your password
   (or use environment variables, or edit `DB_CONFIG` at the top of the script):
   ```
   set DB_USER=root
   set DB_PASSWORD=yourpassword
   ```
5. Run:
   ```
   python student_management.py
   ```

## Database table: `students`
| Column | Type |
|---|---|
| student_id | INT, AUTO_INCREMENT, PRIMARY KEY |
| first_name | VARCHAR(50), NOT NULL |
| last_name | VARCHAR(50), NOT NULL |
| gender | ENUM('Male','Female','Other') |
| email | VARCHAR(100), UNIQUE |
| phone | VARCHAR(20) |
| course | VARCHAR(100), NOT NULL |
| created_at | TIMESTAMP |

## Design notes
- All SQL uses parameterised queries (`%s`) to prevent SQL injection.
- Input validation: required fields, email format, phone format, duplicate email detection.
- When a record is selected, only the Course field is editable, so "Update" changes the course only.
- Delete asks for confirmation before removing a record.

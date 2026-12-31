@echo off
REM Starts the private MySQL server used by this assignment (port 3307, root with no password).
REM Keep this window open while using student_management.py. Close it to stop MySQL.
set DATA=%LOCALAPPDATA%\StudentMySQL\data
if not exist "%DATA%" (
    echo First run: creating the database folder...
    mkdir "%LOCALAPPDATA%\StudentMySQL"
    "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe" --no-defaults --initialize-insecure --datadir="%DATA%" --console
)
echo Starting MySQL on port 3307...
"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe" --no-defaults --datadir="%DATA%" --port=3307 --mysqlx=OFF --console

"""
Student Management System
-------------------------
GUI  : Python Tkinter
DB   : MySQL Server (via mysql-connector-python)

Features:
    1. Add new student records
    2. View all student records
    3. Update a student's course
    4. Delete a student record

Configure the database connection in config.ini (section [mysql]: host, port,
user, password, database), with environment variables (DB_HOST, DB_PORT,
DB_USER, DB_PASSWORD, DB_NAME), or by editing the defaults below.
"""

import configparser
import os
import re
import tkinter as tk
from tkinter import ttk, messagebox

import mysql.connector
from mysql.connector import Error

# --------------------------------------------------------------------------
# Database configuration  (config.ini  >  environment variables  >  defaults)
# --------------------------------------------------------------------------
_ini = configparser.RawConfigParser()  # Raw: passwords may contain '%'
_ini.read(os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.ini"))
_cfg = _ini["mysql"] if _ini.has_section("mysql") else {}

DB_CONFIG = {
    "host": _cfg.get("host", os.getenv("DB_HOST", "localhost")),
    "port": int(_cfg.get("port", os.getenv("DB_PORT", "3306"))),
    "user": _cfg.get("user", os.getenv("DB_USER", "root")),
    "password": _cfg.get("password", os.getenv("DB_PASSWORD", "")),
}
DB_NAME = _cfg.get("database", os.getenv("DB_NAME", "student_db"))

GENDERS = ("Male", "Female", "Other")
COURSES = (
    "Computer Science",
    "Information Technology",
    "Software Engineering",
    "Business Administration",
    "Accounting",
    "Electrical Engineering",
)
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


# --------------------------------------------------------------------------
# Data-access layer
# --------------------------------------------------------------------------
class StudentDB:
    """All MySQL operations live here, using parameterised queries."""

    def __init__(self):
        self._create_database()
        self.conn = mysql.connector.connect(database=DB_NAME, **DB_CONFIG)
        self._create_table()

    @staticmethod
    def _create_database():
        conn = mysql.connector.connect(**DB_CONFIG)
        cur = conn.cursor()
        cur.execute(f"CREATE DATABASE IF NOT EXISTS `{DB_NAME}`")
        cur.close()
        conn.close()

    def _create_table(self):
        cur = self.conn.cursor()
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS students (
                student_id  INT AUTO_INCREMENT PRIMARY KEY,
                first_name  VARCHAR(50)  NOT NULL,
                last_name   VARCHAR(50)  NOT NULL,
                gender      ENUM('Male','Female','Other') NOT NULL,
                email       VARCHAR(100) NOT NULL UNIQUE,
                phone       VARCHAR(20),
                course      VARCHAR(100) NOT NULL,
                created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        self.conn.commit()
        cur.close()

    def _ensure_connection(self):
        if not self.conn.is_connected():
            self.conn.reconnect(attempts=3, delay=1)

    # CREATE
    def add_student(self, first, last, gender, email, phone, course):
        self._ensure_connection()
        cur = self.conn.cursor()
        cur.execute(
            "INSERT INTO students (first_name, last_name, gender, email, phone, course) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            (first, last, gender, email, phone, course),
        )
        self.conn.commit()
        new_id = cur.lastrowid
        cur.close()
        return new_id

    # READ
    def get_students(self, search=""):
        self._ensure_connection()
        cur = self.conn.cursor()
        sql = (
            "SELECT student_id, first_name, last_name, gender, email, phone, course "
            "FROM students"
        )
        params = ()
        if search:
            like = f"%{search}%"
            sql += (
                " WHERE first_name LIKE %s OR last_name LIKE %s "
                "OR email LIKE %s OR course LIKE %s OR CAST(student_id AS CHAR) = %s"
            )
            params = (like, like, like, like, search)
        sql += " ORDER BY student_id"
        cur.execute(sql, params)
        rows = cur.fetchall()
        cur.close()
        return rows

    # UPDATE (course only)
    def update_course(self, student_id, course):
        self._ensure_connection()
        cur = self.conn.cursor()
        cur.execute(
            "UPDATE students SET course = %s WHERE student_id = %s",
            (course, student_id),
        )
        self.conn.commit()
        affected = cur.rowcount
        cur.close()
        return affected

    # DELETE
    def delete_student(self, student_id):
        self._ensure_connection()
        cur = self.conn.cursor()
        cur.execute("DELETE FROM students WHERE student_id = %s", (student_id,))
        self.conn.commit()
        affected = cur.rowcount
        cur.close()
        return affected

    def close(self):
        if self.conn.is_connected():
            self.conn.close()


# --------------------------------------------------------------------------
# GUI layer
# --------------------------------------------------------------------------
class StudentApp:
    COLUMNS = ("ID", "First Name", "Last Name", "Gender", "Email", "Phone", "Course")

    def __init__(self, root, db):
        self.root = root
        self.db = db
        self.selected_id = None

        root.title("Student Management System")
        root.geometry("1100x600")
        root.minsize(900, 500)

        style = ttk.Style()
        style.theme_use("clam")
        style.configure("Treeview", rowheight=26, font=("Segoe UI", 10))
        style.configure("Treeview.Heading", font=("Segoe UI", 10, "bold"))
        style.configure("TButton", font=("Segoe UI", 10), padding=6)

        header = tk.Label(
            root, text="Student Management System",
            font=("Segoe UI", 18, "bold"), bg="#1e3a5f", fg="white", pady=10,
        )
        header.pack(fill="x")

        body = ttk.Frame(root, padding=10)
        body.pack(fill="both", expand=True)

        self._build_form(body)
        self._build_table(body)

        self.status = tk.StringVar(value="Ready")
        ttk.Label(root, textvariable=self.status, relief="sunken", anchor="w",
                  padding=4).pack(fill="x", side="bottom")

        self.refresh()

    # ---------- layout ----------
    def _build_form(self, parent):
        form = ttk.LabelFrame(parent, text="Student Details", padding=10)
        form.pack(side="left", fill="y", padx=(0, 10))

        self.vars = {
            "first": tk.StringVar(), "last": tk.StringVar(),
            "gender": tk.StringVar(), "email": tk.StringVar(),
            "phone": tk.StringVar(), "course": tk.StringVar(),
        }

        fields = [
            ("First Name", ttk.Entry(form, textvariable=self.vars["first"], width=28)),
            ("Last Name", ttk.Entry(form, textvariable=self.vars["last"], width=28)),
            ("Gender", ttk.Combobox(form, textvariable=self.vars["gender"],
                                    values=GENDERS, state="readonly", width=26)),
            ("Email", ttk.Entry(form, textvariable=self.vars["email"], width=28)),
            ("Phone", ttk.Entry(form, textvariable=self.vars["phone"], width=28)),
            ("Course", ttk.Combobox(form, textvariable=self.vars["course"],
                                    values=COURSES, width=26)),
        ]
        for i, (label, widget) in enumerate(fields):
            ttk.Label(form, text=label).grid(row=i, column=0, sticky="w", pady=5)
            widget.grid(row=i, column=1, pady=5, padx=(8, 0))
        self.entry_widgets = [w for _, w in fields]

        btns = ttk.Frame(form)
        btns.grid(row=len(fields), column=0, columnspan=2, pady=(15, 0), sticky="ew")
        for text, cmd in (
            ("Add Student", self.add_student),
            ("Update Course", self.update_course),
            ("Delete Student", self.delete_student),
            ("Clear Form", self.clear_form),
        ):
            ttk.Button(btns, text=text, command=cmd).pack(fill="x", pady=3)

        ttk.Label(form, text="Tip: click a row in the table to select it\n"
                             "for updating its course or deleting it.",
                  foreground="gray").grid(row=len(fields) + 1, column=0,
                                          columnspan=2, pady=(15, 0))

    def _build_table(self, parent):
        right = ttk.Frame(parent)
        right.pack(side="left", fill="both", expand=True)

        bar = ttk.Frame(right)
        bar.pack(fill="x", pady=(0, 8))
        ttk.Label(bar, text="Search:").pack(side="left")
        self.search_var = tk.StringVar()
        search = ttk.Entry(bar, textvariable=self.search_var, width=30)
        search.pack(side="left", padx=6)
        search.bind("<Return>", lambda _e: self.refresh())
        ttk.Button(bar, text="Search", command=self.refresh).pack(side="left")
        ttk.Button(bar, text="View All", command=self.view_all).pack(side="left", padx=6)

        table_frame = ttk.Frame(right)
        table_frame.pack(fill="both", expand=True)
        self.tree = ttk.Treeview(table_frame, columns=self.COLUMNS,
                                 show="headings", selectmode="browse")
        widths = (50, 110, 110, 70, 200, 110, 170)
        for col, w in zip(self.COLUMNS, widths):
            self.tree.heading(col, text=col)
            self.tree.column(col, width=w, anchor="center" if col in ("ID", "Gender") else "w")
        vsb = ttk.Scrollbar(table_frame, orient="vertical", command=self.tree.yview)
        hsb = ttk.Scrollbar(table_frame, orient="horizontal", command=self.tree.xview)
        self.tree.configure(yscrollcommand=vsb.set, xscrollcommand=hsb.set)
        self.tree.grid(row=0, column=0, sticky="nsew")
        vsb.grid(row=0, column=1, sticky="ns")
        hsb.grid(row=1, column=0, sticky="ew")
        table_frame.rowconfigure(0, weight=1)
        table_frame.columnconfigure(0, weight=1)

        self.tree.tag_configure("odd", background="#f2f6fa")
        self.tree.bind("<<TreeviewSelect>>", self.on_select)

    # ---------- helpers ----------
    def _values(self):
        return {k: v.get().strip() for k, v in self.vars.items()}

    def _set_form_locked(self, locked):
        """When a record is selected only the Course field stays editable."""
        for widget in self.entry_widgets[:-1]:
            if isinstance(widget, ttk.Combobox):
                widget.configure(state="disabled" if locked else "readonly")
            else:
                widget.configure(state="disabled" if locked else "normal")

    def _db_error(self, err):
        messagebox.showerror("Database Error", str(err))
        self.status.set("Database error")

    # ---------- actions ----------
    def refresh(self):
        try:
            rows = self.db.get_students(self.search_var.get().strip())
        except Error as err:
            self._db_error(err)
            return
        self.tree.delete(*self.tree.get_children())
        for i, row in enumerate(rows):
            self.tree.insert("", "end", values=["" if v is None else v for v in row],
                             tags=("odd",) if i % 2 else ())
        self.status.set(f"{len(rows)} student record(s) shown")

    def view_all(self):
        self.search_var.set("")
        self.refresh()

    def add_student(self):
        if self.selected_id is not None:
            messagebox.showinfo("Add Student",
                                "Clear the form first to add a new student.")
            return
        v = self._values()
        missing = [name for name, key in (("First Name", "first"), ("Last Name", "last"),
                                          ("Gender", "gender"), ("Email", "email"),
                                          ("Course", "course")) if not v[key]]
        if missing:
            messagebox.showwarning("Missing Data", "Please fill in: " + ", ".join(missing))
            return
        if not EMAIL_RE.match(v["email"]):
            messagebox.showwarning("Invalid Email", "Please enter a valid email address.")
            return
        if v["phone"] and not re.fullmatch(r"[0-9+\-\s]{7,20}", v["phone"]):
            messagebox.showwarning("Invalid Phone", "Phone may contain digits, +, - and spaces only.")
            return
        try:
            new_id = self.db.add_student(v["first"], v["last"], v["gender"],
                                         v["email"], v["phone"] or None, v["course"])
        except mysql.connector.IntegrityError:
            messagebox.showerror("Duplicate", "A student with that email already exists.")
            return
        except Error as err:
            self._db_error(err)
            return
        messagebox.showinfo("Success", f"Student added with ID {new_id}.")
        self.clear_form()
        self.refresh()

    def on_select(self, _event=None):
        sel = self.tree.selection()
        if not sel:
            return
        values = self.tree.item(sel[0], "values")
        self.selected_id = int(values[0])
        self._set_form_locked(False)
        for key, val in zip(("first", "last", "gender", "email", "phone", "course"),
                            values[1:]):
            self.vars[key].set(val)
        self._set_form_locked(True)
        self.status.set(f"Selected student ID {self.selected_id} - "
                        "edit the Course field and click 'Update Course'")

    def update_course(self):
        if self.selected_id is None:
            messagebox.showwarning("No Selection", "Select a student from the table first.")
            return
        course = self.vars["course"].get().strip()
        if not course:
            messagebox.showwarning("Missing Data", "Please enter the new course.")
            return
        try:
            self.db.update_course(self.selected_id, course)
        except Error as err:
            self._db_error(err)
            return
        messagebox.showinfo("Success",
                            f"Course for student ID {self.selected_id} updated to '{course}'.")
        self.clear_form()
        self.refresh()

    def delete_student(self):
        if self.selected_id is None:
            messagebox.showwarning("No Selection", "Select a student from the table first.")
            return
        name = f"{self.vars['first'].get()} {self.vars['last'].get()}"
        if not messagebox.askyesno("Confirm Delete",
                                   f"Delete student ID {self.selected_id} ({name})?\n"
                                   "This cannot be undone."):
            return
        try:
            affected = self.db.delete_student(self.selected_id)
        except Error as err:
            self._db_error(err)
            return
        if affected:
            messagebox.showinfo("Deleted", "Student record deleted.")
        else:
            messagebox.showwarning("Not Found", "That record no longer exists.")
        self.clear_form()
        self.refresh()

    def clear_form(self):
        self.selected_id = None
        self._set_form_locked(False)
        for var in self.vars.values():
            var.set("")
        if self.tree.selection():
            self.tree.selection_remove(self.tree.selection())
        self.status.set("Form cleared")


def main():
    try:
        db = StudentDB()
    except Error as err:
        root = tk.Tk()
        root.withdraw()
        messagebox.showerror(
            "Connection Failed",
            f"Could not connect to MySQL at {DB_CONFIG['host']}:{DB_CONFIG['port']} "
            f"as '{DB_CONFIG['user']}'.\n\n{err}\n\n"
            "Check that MySQL Server is running and the credentials are correct "
            "(set DB_USER / DB_PASSWORD or edit DB_CONFIG).",
        )
        root.destroy()
        return

    root = tk.Tk()
    StudentApp(root, db)

    def on_close():
        db.close()
        root.destroy()

    root.protocol("WM_DELETE_WINDOW", on_close)
    root.mainloop()


if __name__ == "__main__":
    main()

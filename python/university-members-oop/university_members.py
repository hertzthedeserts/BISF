from abc import ABC, abstractmethod


# ---------- Abstract base class ----------
class UniversityMember(ABC):
    @abstractmethod
    def get_role_description(self):
        """Return a description of the member's role."""
        pass


# ---------- Base class ----------
class Person:
    def __init__(self, name, age, email, id_number):
        self.name = name
        self.age = age
        self.email = email
        self.__id_number = id_number          # private attribute

    # Getter and setter for the private attribute
    def get_id_number(self):
        return self.__id_number

    def set_id_number(self, id_number):
        self.__id_number = id_number

    def display_info(self):
        print(f"Name: {self.name}")
        print(f"Age: {self.age}")
        print(f"Email: {self.email}")


# ---------- Derived classes ----------
class Student(Person, UniversityMember):
    def __init__(self, name, age, email, id_number, course, year, grades):
        super().__init__(name, age, email, id_number)
        self.course = course
        self.year = year
        self.grades = grades

    def display_info(self):                    # overridden
        super().display_info()
        print(f"Course: {self.course}")
        print(f"Year: {self.year}")
        print(f"Grades: {self.grades}")

    def get_role_description(self):
        return f"{self.name} is a student pursuing {self.course} (Year {self.year})."


class Staff(Person, UniversityMember):
    def __init__(self, name, age, email, id_number, position, department, salary):
        super().__init__(name, age, email, id_number)
        self.position = position
        self.department = department
        self.salary = salary

    def display_info(self):                    # overridden
        super().display_info()
        print(f"Position: {self.position}")
        print(f"Department: {self.department}")
        print(f"Salary: {self.salary}")

    def get_role_description(self):
        return f"{self.name} works as {self.position} in the {self.department} department."


# ---------- Polymorphic function ----------
def show_person_details(person: Person):
    print("-" * 40)
    person.display_info()          # calls Student's or Staff's version
    if isinstance(person, UniversityMember):
        print("Role:", person.get_role_description())


# ---------- Demonstration ----------
if __name__ == "__main__":
    s = Student("Alice Wanjiru", 20, "alice@uni.ac.ke", "S001",
                "Computer Science", 2, {"Python": 85, "Maths": 78})
    t = Staff("Dr. John Otieno", 40, "john@uni.ac.ke", "T100",
              "Lecturer", "ICT", 120000)

    show_person_details(s)
    show_person_details(t)

    print("-" * 40)
    print("Student ID:", s.get_id_number())
    s.set_id_number("S999")
    print("Updated Student ID:", s.get_id_number())
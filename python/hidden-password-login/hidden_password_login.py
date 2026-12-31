import getpass

password = "admin123"
attempts = 3

while attempts > 0:
    user_input = getpass.getpass("Enter password: ")

    if user_input == password:
        print("Access granted.")
        break
    else:
        attempts -= 1
        print("Access denied. Attempts left:", attempts)

if attempts == 0:
    print("System locked. Try again later.")

import getpass

from hello import user_input

password = "admin1234"
attempts = 3

while attempts > 0:
    user_input = getpass.getpass("Enter your password: ")
    if user_input == password:
        print("Access Granted.")
        break
    else:
        attempts -= 1
        print("Access Denied. Attempts left:", attempts)
if attempts == 0:
    print("system locked. Try again later."
              )

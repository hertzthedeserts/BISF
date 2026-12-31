password  =   "admin1234"
attempts = 3

while attempts > 0:
    user_input = (input
                  ("enter your password  "))

    if user_input == password:
        print("Access granted")
        break
    else:
        attempts -= 1
        print("Access denied. Attempts left:", attempts)
if attempts == 0:
     print("system locked.try again later.")
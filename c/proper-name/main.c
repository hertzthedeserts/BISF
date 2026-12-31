#include <stdio.h>
#include <ctype.h>
#include <string.h>

int main() {
    char name[100];
    int i;
    
    printf("Enter your name: ");
    fgets(name, sizeof(name), stdin);
    
    // Remove newline character
    name[strcspn(name, "\n")] = 0;
    
    // Convert first character to uppercase
    if (strlen(name) > 0) {
        name[0] = toupper(name[0]);
    }
    
    // Process the rest of the string
    for (i = 1; name[i] != '\0'; i++) {
        if (name[i-1] == ' ') {
            name[i] = toupper(name[i]);
        } else {
            name[i] = tolower(name[i]);
        }
    }
    
    printf("The proper way to write your name is %s.\n", name);
    
    return 0;
}
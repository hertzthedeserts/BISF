def generate_fibonacci(n_terms):
    """
    Generates the Fibonacci sequence up to a specified number of terms.

    The sequence starts with 0 and 1, and each subsequent number is the
    sum of the two preceding ones.

    Args:
        n_terms (int): The number of terms to generate in the sequence.

    Returns:
        list: A list containing the Fibonacci sequence.
    """
    # Handle edge cases for 0, 1, and 2 terms
    if n_terms <= 0:
        return []
    elif n_terms == 1:
        return [0]
    elif n_terms == 2:
        return [0, 1]

    # Initialize the sequence with the first two terms
    sequence = [0, 1]

    # Generate the remaining terms
    while len(sequence) < n_terms:
        # The next term is the sum of the last two terms
        next_term = sequence[-1] + sequence[-2]
        sequence.append(next_term)

    return sequence


# --- Example Usage ---

# Define how many terms we want
terms_to_generate = 10

# Generate the sequence
fib_sequence = generate_fibonacci(terms_to_generate)

# Print the results
print(f"Generating the Fibonacci sequence for {terms_to_generate} terms:")
print(fib_sequence)

# Another example with 5 terms
print("\nExample with 5 terms:")
print(generate_fibonacci(5))

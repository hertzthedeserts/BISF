from flask import Flask, request

app = Flask(__name__)

FORM_HTML = """
<!DOCTYPE html>
<html>
<head><title>Greeting App</title></head>
<body>
    <h2>Enter your name</h2>
    {error}
    <form method="POST" action="/greet">
        <input type="text" name="name" placeholder="Your name">
        <button type="submit">Submit</button>
    </form>
</body>
</html>
"""


# Route 1: show the form
@app.route("/")
def index():
    return FORM_HTML.format(error="")


# Route 2: accept the submitted name and greet the user
@app.route("/greet", methods=["POST"])
def greet():
    name = request.form.get("name", "").strip()

    if not name:
        error = '<p style="color:red;">Name cannot be empty.</p>'
        return FORM_HTML.format(error=error)

    return f"<h2>Hello, {name}! Welcome to Flask.</h2><a href='/'>Back</a>"


if __name__ == "__main__":
    app.run(debug=True)
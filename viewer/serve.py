"""Simple HTTP server to serve the Three.js viewer locally."""
import http.server
import socketserver
import webbrowser
import os

PORT = 8080
DIR = os.path.dirname(os.path.abspath(__file__))

os.chdir(DIR)

Handler = http.server.SimpleHTTPRequestHandler
Handler.extensions_map.update({
    '.js':   'application/javascript',
    '.json': 'application/json',
    '.html': 'text/html',
    '.css':  'text/css',
})

print(f"🌐 Starting server at http://localhost:{PORT}")
print("📁 Serving from:", DIR)
print("Press Ctrl+C to stop.\n")

webbrowser.open(f"http://localhost:{PORT}")

with socketserver.TCPServer(("", PORT), Handler) as httpd:
    httpd.serve_forever()

// Check if user is already logged in as broadcaster
document.addEventListener('DOMContentLoaded', async () => {
    try {
        const response = await fetch('/api/check-auth');
        const data = await response.json();

        if (data.authenticated && data.role === 'broadcaster') {
            // Broadcaster is already logged in, redirect to broadcast page
            window.location.href = '/broadcast.html';
        }
        // If viewer, stay on login page so they can login as broadcaster if needed
    } catch (error) {
        console.error('Auth check failed:', error);
    }
});

// Login form handler
const loginForm = document.getElementById('loginForm');
const errorMessage = document.getElementById('errorMessage');
const loginBtn = document.getElementById('loginBtn');

loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value;

    // Hide previous error
    errorMessage.classList.remove('show');
    errorMessage.textContent = '';

    // Show loading state
    loginBtn.classList.add('loading');
    loginBtn.disabled = true;

    try {
        const response = await fetch('/api/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ username, password })
        });

        const data = await response.json();

        if (response.ok && data.success) {
            // Redirect to broadcast page (logged in as broadcaster)
            window.location.href = '/broadcast.html';
        } else {
            // Show error message
            errorMessage.textContent = data.error || 'Login failed. Please try again.';
            errorMessage.classList.add('show');
        }
    } catch (error) {
        console.error('Login error:', error);
        errorMessage.textContent = 'Connection error. Please try again.';
        errorMessage.classList.add('show');
    } finally {
        // Reset loading state
        loginBtn.classList.remove('loading');
        loginBtn.disabled = false;
    }
});

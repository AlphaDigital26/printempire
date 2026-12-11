const express = require('express');
const cors = require('cors');
const nodemailer = require('nodemailer');
const rateLimit = require('express-rate-limit');
const helmet = require("helmet");
const compression = require("compression");
const path = require('path');
const dns = require('dns');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// When hosted behind a reverse proxy / load balancer (Render, Railway, Nginx, Cloudflare...),
// set TRUST_PROXY (usually 1 = number of proxies) so the rate limiter sees each visitor's real IP.
// Leave it unset when Node is exposed directly, otherwise clients could spoof their IP.
if (process.env.TRUST_PROXY) {
    const tp = process.env.TRUST_PROXY;
    app.set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : tp);
}

// Middleware
app.use(cors({
    origin: [
        "https://www.theprintempire.in",
        "https://theprintempire.in"
    ]
}));
app.use(helmet());
app.use(compression());

// Parse URL-encoded bodies (as sent by standard HTML forms and fetch FormData)
app.use(express.urlencoded({ extended: true }));
// Parse JSON bodies
app.use(express.json());

// Serve only the public site files (keeps server.js, package.json, node_modules private)
app.use(express.static(path.join(__dirname, 'public')));

// Escape user input before inserting it into the HTML email
const escapeHtml = (str) => String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

// Configure Nodemailer transport
//
// Nodemailer normally does its own DNS lookups (dns.resolve4/resolve6). On some networks those are
// slow (a dead DNS server costs 5s per try) and IPv6 may be unreachable, which made the contact form
// hang for 30-40s before failing. So we resolve the SMTP host with the operating system's resolver
// (dns.lookup, fast and cached), prefer IPv4, and hand Nodemailer the IP. tls.servername keeps the
// TLS certificate check against the real hostname, so security is unchanged.
const SMTP_HOST = process.env.SMTP_HOST;

const resolveSmtpHost = async () => {
    try {
        return (await dns.promises.lookup(SMTP_HOST, { family: 4 })).address;
    } catch {
        try { return (await dns.promises.lookup(SMTP_HOST)).address; } catch { return SMTP_HOST; }
    }
};

const createTransporter = async () => nodemailer.createTransport({
    host: await resolveSmtpHost(),
    port: Number(process.env.SMTP_PORT),
    secure: process.env.SMTP_SECURE === 'true', // true for port 465, false for other ports
    tls: { servername: SMTP_HOST },
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    },
    // Fail within seconds instead of minutes if the mail server can't be reached
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 20000
});

// Explain the most common SMTP failures in plain words in the server log
const explainSmtpError = (error) => {
    if (error.code === 'EAUTH') {
        return 'SMTP login rejected: check SMTP_USER and SMTP_PASS in .env. For Gmail, SMTP_PASS must be an App Password created for the SAME account as SMTP_USER (Google Account -> Security -> App passwords).';
    }
    if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS'].includes(error.code)) {
        return `Could not reach the mail server ${SMTP_HOST}:${process.env.SMTP_PORT} (${error.code}). Check SMTP_HOST/SMTP_PORT and your network/firewall.`;
    }
    return null;
};

//Rate limiting middleware to prevent abuse
const contactLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // Limit each IP to 5 requests per `windowMs`
    message: { success: false, message: 'Too many requests sent from this IP, please try again after 15 minutes.' },
    standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
});

// Contact form API endpoint
app.post('/api/contact', contactLimiter, async (req, res) => {
    try {
        const { name, company, email, phone, countryCode, industry, quantity, subject, message, website_url } = req.body;

        // Honeypot: real visitors never see/fill this field, bots usually do.
        // Pretend success so the bot doesn't retry, but send nothing.
        if (website_url) {
            return res.status(200).json({ success: true, message: 'Thank you! Your message has been sent successfully.' });
        }

        // Basic validation
        if (!name || !email || !phone || !subject || !message) {
            return res.status(400).json({ success: false, message: 'Name, email, phone, subject, and message are required.' });
        }

        // Reject non-string values (e.g. arrays/objects sent via JSON)
        const optional = [company, industry, quantity];
        if (![name, email, phone, subject, message].every(v => typeof v === 'string') ||
            !optional.every(v => v === undefined || typeof v === 'string')) {
            return res.status(400).json({ success: false, message: 'Invalid form data.' });
        }

        // Length limits (match the maxlength attributes in the form)
        const tooLong = message.length > 5000 || subject.length > 200 || name.length > 100 ||
            phone.length > 30 || optional.some(v => v && v.length > 150);
        if (tooLong) {
            return res.status(400).json({ success: false, message: 'Some fields are too long. Please shorten your message.' });
        }

        // The email goes into the Reply-To header, so only accept a plain address
        if (email.length > 254 || !/^[^\s@<>"',;()]+@[^\s@<>"',;()]+\.[^\s@<>"',;()]+$/.test(email.trim())) {
            return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
        }

        // Prefix the selected country code unless the visitor already typed one (e.g. "+44 ...")
        const validCode = typeof countryCode === 'string' && /^\+\d{1,4}$/.test(countryCode);
        const fullPhone = (validCode && !phone.trim().startsWith('+'))
            ? `${countryCode} ${phone.trim()}`
            : phone.trim();

        const safe = {
            name: escapeHtml(name),
            company: escapeHtml(company || 'N/A'),
            email: escapeHtml(email),
            phone: escapeHtml(fullPhone),
            industry: escapeHtml(industry || 'N/A'),
            quantity: escapeHtml(quantity || 'N/A'),
            subject: escapeHtml(subject),
            message: escapeHtml(message).replace(/\n/g, '<br>')
        };

        // Construct the email
        const mailOptions = {
            // Object form lets Nodemailer encode the display name safely (quotes, unicode, etc.)
            // Sent from the business mailbox (SMTP_USER, e.g. info@theprintempire.in); the customer's name is shown
            // so enquiries are easy to spot. Replying goes to the customer thanks to replyTo below.
            from: { name: `${name.trim().slice(0, 80)} (via website)`, address: process.env.SMTP_USER },
            replyTo: email.trim(),
            to: process.env.RECEIVER_EMAIL || process.env.SMTP_USER, // Who receives the email
            subject: `Website Enquiry: ${subject}`,
            text: `
New enquiry received through the website (theprintempire.in).

Name: ${name}
Company: ${company || 'N/A'}
Email: ${email}
Phone: ${fullPhone}
Industry: ${industry || 'N/A'}
Approx. Quantity: ${quantity || 'N/A'}
Subject: ${subject}

Message:
${message}
            `,
            html: `
                <h3>New Website Enquiry</h3>
                <p><strong>Name:</strong> ${safe.name}</p>
                <p><strong>Company:</strong> ${safe.company}</p>
                <p><strong>Email:</strong> ${safe.email}</p>
                <p><strong>Phone:</strong> ${safe.phone}</p>
                <p><strong>Industry:</strong> ${safe.industry}</p>
                <p><strong>Approx. Quantity:</strong> ${safe.quantity}</p>
                <p><strong>Subject:</strong> ${safe.subject}</p>
                <br/>
                <p><strong>Message:</strong></p>
                <p>${safe.message}</p>
            `
        };

        // Send the email
        const transporter = await createTransporter();
        await transporter.sendMail(mailOptions);

        res.status(200).json({ success: true, message: 'Thank you! Your message has been sent successfully.' });
    } catch (error) {
        const hint = explainSmtpError(error);
        if (hint) console.error('Error sending email:', hint);
        console.error('Error sending email:', error);
        res.status(500).json({ success: false, message: 'Sorry, there was an error sending your message. Please try again later.' });
    }
});

// Start the server
app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);

    // Check the email settings once at startup so problems show up here, not when a visitor submits
    createTransporter()
        .then(t => t.verify())
        .then(() => console.log(`Email (SMTP) ready: ${SMTP_HOST}`))
        .catch(error => console.error('Email (SMTP) NOT working:', explainSmtpError(error) || error.message));
});
if (!process.env.SMTP_HOST?.trim()) process.env.SMTP_HOST = "127.0.0.1";
if (!process.env.SMTP_PORT?.trim()) process.env.SMTP_PORT = "1025";
if (!process.env.SMTP_SECURE?.trim()) process.env.SMTP_SECURE = "false";
if (!process.env.SMTP_FROM_EMAIL?.trim()) process.env.SMTP_FROM_EMAIL = "no-reply@sitesentinel.local";
if (!process.env.SMTP_FROM_NAME?.trim()) process.env.SMTP_FROM_NAME = "SiteSentinel";

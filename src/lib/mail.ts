import nodemailer from "nodemailer";
import type Mail from "nodemailer/lib/mailer";
import { isPlaceholderEmail } from "@/lib/user/placeholder-email";

export const mailTransport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === "true", // true for 465, false for other ports
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    },
    tls: {
        rejectUnauthorized: process.env.SMTP_REJECT_UNAUTHORIZED !== "false",
    }
});


export async function sendMail(to: string, subject: string, html: string, extra?: Pick<Mail.Options, "messageId" | "headers">) {
    if (isPlaceholderEmail(to)) return { success: false, error: "No email address yet (Telegram sign-up)" };
    try {
        console.log(`📮 SMTP send attempt -> host=${process.env.SMTP_HOST}:${process.env.SMTP_PORT} to=${to} subject=${subject}`);
        const sentMail = await mailTransport.sendMail({
            from: process.env.SMTP_FROM,
            to,
            subject,
            html,
            ...extra,
        });

        if (sentMail.messageId) console.log(`Mail sent to ${to}: ${sentMail.messageId}`);

        sentMail.rejected.forEach(r => {
            console.error(`Mail to ${r} was rejected`);
        });

        const error = sentMail.rejected.find(r => r === to);
        return { success: !error, error, messageId: sentMail.messageId };
    } catch (err) {
        console.error(`Mail transport error sending to ${to}:`, err);
        return { success: false, error: err };
    }
}
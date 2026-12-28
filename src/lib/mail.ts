import { serverEnv } from "@/env/server";
import nodemailer from "nodemailer";
import type Mail from "nodemailer/lib/mailer";
import { isPlaceholderEmail } from "@/lib/user/placeholder-email";

export const mailTransport = nodemailer.createTransport({
    host: serverEnv.SMTP_HOST,
    port: serverEnv.SMTP_PORT,
    secure: serverEnv.SMTP_SECURE, // true for 465, false for other ports
    auth: {
        user: serverEnv.SMTP_USER,
        pass: serverEnv.SMTP_PASS
    },
    tls: {
        rejectUnauthorized: serverEnv.SMTP_REJECT_UNAUTHORIZED,
    }
});


export async function sendMail(to: string, subject: string, html: string, extra?: Pick<Mail.Options, "messageId" | "headers">) {
    if (isPlaceholderEmail(to)) return { success: false, error: "No email address yet (Telegram sign-up)" };
    try {
        const sentMail = await mailTransport.sendMail({
            from: serverEnv.SMTP_FROM,
            to,
            subject,
            html,
            ...extra,
        });

        if (sentMail.messageId) console.log(`Mail sent: ${sentMail.messageId}`);

        if (sentMail.rejected.length) console.error(`Mail rejected for ${sentMail.rejected.length} recipient(s)`);

        const error = sentMail.rejected.find(r => r === to);
        return { success: !error, error, messageId: sentMail.messageId };
    } catch (err) {
        console.error(`Mail transport error sending to ${to}:`, err);
        return { success: false, error: err };
    }
}
interface EventMessageMailProps {
  eventName: string;
  subject: string;
  body: string;
  eventUrl: string;
  /** Present only for optional (marketing) messages. */
  unsubscribeUrl?: string;
}

const styles = {
  container: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    maxWidth: "640px",
    margin: "0 auto",
    padding: "24px",
    color: "#1f2937",
  },
  eyebrow: { margin: "0 0 4px", fontSize: "13px", color: "#64748b" },
  title: { margin: "0 0 16px", fontSize: "22px" },
  paragraph: { margin: "0 0 14px", fontSize: "15px", lineHeight: 1.6, whiteSpace: "pre-wrap" as const },
  link: { color: "#1976d2" },
  footer: { marginTop: "32px", paddingTop: "16px", borderTop: "1px solid #e5e7eb", fontSize: "12px", color: "#64748b" },
};

export default function EventMessageMail({ eventName, subject, body, eventUrl, unsubscribeUrl }: EventMessageMailProps) {
  return (
    <div style={styles.container}>
      <p style={styles.eyebrow}>{eventName}</p>
      <h1 style={styles.title}>{subject}</h1>
      {body.split(/\n{2,}/).map((paragraph, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static paragraphs never reorder
        <p key={index} style={styles.paragraph}>{paragraph}</p>
      ))}
      <div style={styles.footer}>
        <p>
          Sent by the organizers of <a href={eventUrl} style={styles.link}>{eventName}</a> via Ventry.
        </p>
        {unsubscribeUrl ? (
          <p>
            <a href={unsubscribeUrl} style={styles.link}>Unsubscribe</a> from optional organizer messages for this event.
            Essential notices about your registration will still be sent.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * What an error log may say: the kind of error, its code and where it happened.
 * Never the message: error messages quote what was being saved or read (a payee,
 * an email subject, a policy number, the model's own words), and logs outlive it.
 */
export declare function safeError(err: unknown): string;

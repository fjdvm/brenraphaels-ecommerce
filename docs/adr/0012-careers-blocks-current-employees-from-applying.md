# Careers blocks current Employees from applying

Someone who already works at Bren Raphael's must not apply for another job through Careers with the same email. They can still browse Job Postings, but the Apply action is replaced by a message and a **Go to Portal** button, and a submission is refused on the server.

- **Who.** A current Employee is an `hrms_employees` row with status Onboarding, Probationary or Regular (HRMS's current Employees). Resigned, Terminated and AWOL people can apply again.
- **Which email.** The Applicant's signed-in email is compared, ignoring case and surrounding spaces, with the Employee's personal email (`hrms_employees.email`, copied from their Application) and with the work email of their live Portal account request (`hrms_account_requests.work_email`, status requested, seen, account_created or login_sent).
- **How Careers knows.** Careers reads the two HRMS tables in the shared database (HRMS ADR-0001) through `readHrms`, as it already does for an Employee's start date. It is a read, so no HRMS endpoint is needed (writes still go through HRMS, ADR-0002 there). Until HRMS has created the tables, nobody counts as a current Employee.
- **Where it is enforced.** `submitApplication` refuses with the same message before anything is saved; the Job Posting's Apply card and the Apply page show the message and link to `${PORTAL_URL}/login`. Without `PORTAL_URL` the message shows with no button.
- **Identity.** An Applicant and an Employee stay separate identities, with separate accounts. This is the one place Careers links them, by email only, to answer one question: does this person work here now?

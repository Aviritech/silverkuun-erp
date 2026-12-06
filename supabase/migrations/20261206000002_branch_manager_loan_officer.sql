-- Loan applications (sosa, 6 Dec 2026): the Branch Manager is the loan officer for the first step. They start the
-- application and complete it themselves (guarantors, documents, submit for appraisal), and are recorded as its
-- account officer. Giving branch_manager credit.manage (for their own branch, like every branch permission) lets
-- them do the officer's work and puts them in the list of account officers. Re-runnable.

insert into public.role_permissions (role_code, permission_code) values ('branch_manager', 'credit.manage')
on conflict do nothing;

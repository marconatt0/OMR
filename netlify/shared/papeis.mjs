// Papéis (roles) dos usuários. O que cada papel libera será definido depois; por enquanto só ficam gravados no login.
export const PAPEIS = { admin: "Admin", infra: "Infra", tecnico: "Técnico" };
export const papelValido = p => Object.prototype.hasOwnProperty.call(PAPEIS, p);

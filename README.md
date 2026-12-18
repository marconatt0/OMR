# IM · Infrastructure Management

Site interno para acompanhar os sites da rede no RS. Ele reúne um mapa por regional, relatórios de autonomia de bateria, uma calculadora de autonomia e uma área de pendências (MOS).

## O que tem

- **Mapa do RS** (cada site aparece como um pino, e as regionais têm cores próprias) dividido em 8 regionais, com um pino por site. É possível filtrar por regional, por equipamento (por exemplo gerador, bateria, ar-condicionado, UPS, GPON e monosite) e por faixa de autonomia. Há também pesquisa de site, ficha do site e um mapa de calor da autonomia por regional.
- **Relatórios** de autonomia por regional e por cidade, com gráficos que podem ser baixados em imagem.
- **Cálculo de autonomia de bateria**, mostrando o tempo estimado para diferentes níveis de carga.
- **MOS**, com a lista de pendências dos sites, que pode ser atualizada a partir de uma nova planilha.
- **Sopro**, a gestão dos chamados do Portal: indicadores por estação, empresa e status, histórico de resolução, eficiência das empresas, resumo executivo com relatório em Excel, rankings de ninhos e zeladoria e uma consulta rápida por estação. A planilha mais recente é buscada sozinha no e-mail, e também dá para enviar um arquivo.
- **Home / Chamados**, área ainda em construção.

## Acesso com autenticador

O site só abre para quem foi autorizado. O login combina três coisas: e-mail, senha e um código de 6 dígitos que muda a cada 30 segundos, gerado no celular pelo **Microsoft Authenticator** (também funciona com Google Authenticator e apps parecidos).

Quem esquecer a senha usa a opção "Esqueci a senha", ao lado de "Solicitar acesso" na tela de login: basta informar o código do aplicativo e escolher uma nova senha. Sem o celular, é preciso pedir ao administrador.

Como a pessoa entra pela primeira vez:

1. Ela pede acesso informando nome e e-mail da empresa.
2. O administrador recebe o pedido por e-mail, escolhe o papel dela e aprova.
3. A pessoa recebe um e-mail com um link de cadastro, escaneia o QR code no aplicativo (adicionando uma conta do tipo "Outra conta") e cria a senha.
4. A partir daí, entra com e-mail, senha e o código do aplicativo.

Algumas regras de segurança: depois de várias tentativas erradas o acesso é bloqueado por um tempo, a sessão expira depois de algumas horas, e quem trocar de celular pede ao administrador para refazer o cadastro.

| Papel | O que vê | Edita |
|---|---|---|
| Técnico | Home, Infra, Sopro e cálculo de autonomia | Não |
| Infra | Tudo, incluindo MOS | Sim |
| Admin | Tudo, mais a administração de acessos | Sim, e tem o modo ensaio |

O **modo ensaio** permite ao administrador editar informações e ver chamados de teste sem alterar os dados normais.

## Aparência

- Tema claro ou escuro, escolhido por um botão no cabeçalho.
- O zoom do mapa abre travado, para não atrapalhar a rolagem da página, e pode ser liberado por um cadeado.
- O site foi pensado para funcionar bem no computador e no celular, com foco visível, navegação por teclado e respeito à preferência por menos movimento.

## Dados e segurança

Os dados da empresa (sites, planilhas, coordenadas e o site já montado) não ficam neste repositório. O repositório contém apenas o código.

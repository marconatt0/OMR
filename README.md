# OMR

Site interno para acompanhar os sites da rede no RS. Ele reúne um mapa por regional, relatórios de autonomia de bateria, uma calculadora de autonomia e uma área de pendências (MOS).

## O que tem

- **Mapa do RS** dividido em 8 regionais, com um pino por site. É possível filtrar por regional, por equipamento (por exemplo gerador, bateria, ar-condicionado, UPS, GPON e monosite) e por faixa de autonomia. Há também pesquisa de site, ficha do site e um mapa de calor da autonomia por regional.
- **Relatórios** de autonomia por regional e por cidade, com gráficos que podem ser baixados em imagem.
- **Cálculo de autonomia de bateria**, mostrando o tempo estimado para diferentes níveis de carga.
- **MOS**, com a lista de pendências dos sites, que pode ser atualizada a partir de uma nova planilha.
- **Home / Chamados**, área ainda em construção.

## Acesso

O site é protegido. Cada pessoa pede acesso, o administrador aprova e define o papel, e o login usa e-mail, senha e um código gerado pelo aplicativo autenticador no celular. A sessão expira depois de algumas horas.

| Papel | O que vê | Edita |
|---|---|---|
| Técnico | Home, OMR e cálculo de autonomia | Não |
| Infra | Tudo, incluindo MOS | Sim |
| Admin | Tudo, mais a administração de acessos | Sim, e tem o modo ensaio |

O **modo ensaio** permite ao administrador editar informações e ver chamados de teste sem alterar os dados normais.

## Aparência

- Tema claro ou escuro, escolhido por um botão no cabeçalho.
- O zoom do mapa abre travado, para não atrapalhar a rolagem da página, e pode ser liberado por um cadeado.
- O site foi pensado para funcionar bem no computador e no celular, com foco visível, navegação por teclado e respeito à preferência por menos movimento.

## Dados e segurança

Os dados da empresa (sites, planilhas, coordenadas e o site já montado) não ficam neste repositório. O repositório contém apenas o código.

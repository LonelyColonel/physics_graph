"""Markdown renderer which keeps math tokens out of Markdown escaping."""
import mistune
from mistune.plugins.math import math, math_in_list, math_in_quote
from mistune.util import escape


def parse_tex_block(block, match, state):
    state.append_token({'type': 'block_math', 'raw': (match.groupdict().get('tex_block_text') or match.groupdict().get('dollar_block_text') or '')})
    return match.end() + 1


def parse_tex_inline(inline, match, state):
    state.append_token({'type': 'inline_math', 'raw': match.group('tex_inline_text')})
    return match.end()


def tex_delimiters(md):
    md.block.register('dollar_block_oneline', r'^ {0,3}\$\$(?P<dollar_block_text>[^\n]+?)\$\$[ \t]*$', parse_tex_block, before='list')
    md.block.register('tex_block', r'^ {0,3}\\\[(?P<tex_block_text>[\s\S]*?)\\\][ \t]*$', parse_tex_block, before='list')
    md.inline.register('tex_inline', r'\\\((?P<tex_inline_text>[\s\S]*?)\\\)', parse_tex_inline, before='escape')
    md.block.insert_rule(md.block.list_rules, 'tex_block', before='list')
    md.block.insert_rule(md.block.block_quote_rules, 'tex_block', before='list')


def render_markdown(body):
    # A fresh parser avoids sharing mutable state between HTTP requests.
    md = mistune.create_markdown(escape=True, plugins=[math, tex_delimiters, math_in_quote, math_in_list, 'table'])
    return md(body or '_Содержание пока не добавлено._')

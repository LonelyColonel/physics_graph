"""Import existing v0.1 Markdown files without modifying the old project."""
from pathlib import Path
import argparse
import shutil
from datetime import datetime
import yaml


def index(directory):
    result = {}
    for path in directory.rglob('*.md'):
        text = path.read_text(encoding='utf-8')
        parts = text.split('---', 2)
        if len(parts) != 3 or parts[0].strip():
            raise ValueError(f'Некорректный YAML-заголовок: {path}')
        data = yaml.safe_load(parts[1])
        item_id = data.get('id') if isinstance(data, dict) else None
        if not isinstance(item_id, str) or not item_id:
            raise ValueError(f'Отсутствует ID: {path}')
        if item_id in result:
            raise ValueError(f'Повторяющийся ID {item_id}: {path}')
        result[item_id] = path
    return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('old_project', type=Path, help='Путь к папке старого проекта (с knowledge/)')
    args=parser.parse_args()
    old=args.old_project.resolve()/'knowledge'
    new=Path(__file__).resolve().parent/'knowledge'
    if old==new or not old.is_dir():
        parser.error('Укажите отдельную папку старого проекта с knowledge/')
    plans=[]
    for kind in ('nodes','relations'):
        before=index(old/kind); after=index(new/kind)
        for item_id, src in before.items():
            dest=after.get(item_id,new/kind/src.relative_to(old/kind))
            if dest.exists() and item_id not in after:
                raise ValueError(f'Конфликт имён файлов: {dest}')
            plans.append((src,dest))
    backup=new.parent/('knowledge_backup_'+datetime.now().strftime('%Y%m%d_%H%M%S_%f'))
    shutil.copytree(new,backup)
    for src,dest in plans:
        dest.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(src,dest)
    print(f'Импортировано файлов: {len(plans)}. Старый проект не изменён.')
    print(f'Резервная копия демонстрационной базы: {backup}')
    print('При совпадении ID сохранена ваша старая версия. Новые демонстрационные объекты остаются.')

if __name__=='__main__': main()


import os

file_path = r"c:\Users\User\Desktop\dkzlibrary\frontend\app.js"

with open(file_path, "r", encoding="utf-8") as f:
    content = f.read()

target_block = """  path.forEach((segment, index) => {
    if (index > 0) {
      const sep = document.createElement('span');
      sep.className = 'dkz-bc-separator';
      sep.textContent = ' / '; // Text content allows spacing
      bcLine.appendChild(sep);
    }

    const el = document.createElement('span');
    el.className = 'dkz-bc-item';
    if (index === path.length - 1) el.classList.add('active');
    el.textContent = segment.name;
    el.onclick = () => {
      // Only navigate if not active (last item)
      if (segment.id !== currentFolderId) {
        setView('drive', segment.id);
      }
    };
    bcLine.appendChild(el);
  });"""
b
replacement_block = """  path.forEach((segment, index) => {
    // Determine if this is the first item (Home/My Drive)
    const isHome = index === 0;

    if (index > 0) {
      const sep = document.createElement('i');
      sep.className = 'ph-bold ph-caret-right dkz-bc-separator';
      bcLine.appendChild(sep);
    }

    const el = document.createElement('div');
    el.className = 'dkz-bc-item';
    
    // Render content
    if (isHome) {
      // Custom Home Icon Structure
      const wrapper = document.createElement('div');
      wrapper.className = 'bc-home-icon-wrapper';
      
      const folderIcon = document.createElement('i');
      folderIcon.className = 'ph ph-folder bc-home-folder';
      
      const houseIcon = document.createElement('i');
      houseIcon.className = 'ph-fill ph-house bc-home-house';
      
      wrapper.appendChild(folderIcon);
      wrapper.appendChild(houseIcon);
      
      el.appendChild(wrapper);
      el.title = segment.name; 
      
    } else {
      el.textContent = segment.name;
    }

    if (index === path.length - 1) {
       el.classList.add('active');
    }

    el.onclick = () => {
      if (segment.id !== currentFolderId) {
        setView('drive', segment.id);
      }
    };
    
    bcLine.appendChild(el);
  });"""

if target_block.replace("\\r\\n", "\\n") in content.replace("\\r\\n", "\\n"):
    new_content = content.replace(target_block, replacement_block)
    # Handle potential line ending mismatch in memory
    # Actually, let's allow for flexible whitespace or line endings?
    # No, strict replacement first.
    pass
else:
    # Try normalization
    print("Target not found directly. Attempting normalized replacement.")
    # This is rough but let's try to just find the start and end indices
    start_marker = "path.forEach((segment, index) => {"
    end_marker = "bcLine.appendChild(el);\n  });"
    
    start_idx = content.find(start_marker)
    end_idx = content.find(end_marker, start_idx)
    
    if start_idx != -1 and end_idx != -1:
        end_idx += len(end_marker)
        print(f"Found block from {start_idx} to {end_idx}")
        new_content = content[:start_idx] + replacement_block + content[end_idx:]
    else:
        print("Could not find block markers.")
        exit(1)

with open(file_path, "w", encoding="utf-8") as f:
    f.write(new_content)

print("Successfully patched app.js")
